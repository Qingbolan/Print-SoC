//! The queue receives one PDF per attempt. Copy finished sheets locally so
//! output does not depend on the remote lpr implementation's copy support.
use crate::types::{DuplexMode, PrintJob};
use lopdf::{dictionary, Document, Object};
use std::path::Path;
use tempfile::TempPath;

pub(crate) enum SubmissionPdf {
    Retained(String),
    Expanded(TempPath),
}

impl SubmissionPdf {
    pub fn prepare(job: &PrintJob, cancelled: impl Fn() -> bool) -> Result<Self, String> {
        let settings = &job.settings;
        let cached = crate::pdf_service::job_layout_path(&job.id)?.exists();
        let path = if job.native.is_none()
            && (cached
                || settings.pages_per_sheet > 1
                || settings.booklet
                || !matches!(settings.page_range, crate::types::PageRange::All))
        {
            crate::pdf_service::retained_layout(job, &cancelled)?
        } else {
            job.file_path.clone()
        };
        let copies = job.settings.copies;
        if copies == 1 {
            return Ok(Self::Retained(path));
        }
        let duplex = !matches!(job.settings.duplex, DuplexMode::Simplex);
        let collated = job
            .native
            .as_ref()
            .and_then(|n| {
                n.options
                    .get("collate")
                    .or_else(|| n.options.get("Collate"))
            })
            .is_none_or(|v| !v.eq_ignore_ascii_case("false"));
        expand(Path::new(&path), copies, duplex, collated, cancelled)
            .map(Self::Expanded)
            .map_err(|e| format!("Cannot prepare {copies} copies: {e}"))
    }

    pub fn path(&self) -> &Path {
        match self {
            Self::Retained(path) => Path::new(path),
            Self::Expanded(path) => path,
        }
    }
}

fn expand(
    path: &Path,
    copies: u32,
    duplex: bool,
    collated: bool,
    cancelled: impl Fn() -> bool,
) -> Result<TempPath, Box<dyn std::error::Error>> {
    let mut doc = Document::load(path)?;
    if doc.is_encrypted() {
        return Err("Unlock the PDF before printing".into());
    }
    let pages: Vec<_> = doc.page_iter().collect();
    let sides = if duplex { 2 } else { 1 };
    let pad = duplex && pages.len() % 2 == 1;
    // Bound the number of new page dictionaries before allocating them.
    let count = (pages.len() + usize::from(pad))
        .checked_mul(copies as usize)
        .filter(|&n| (1..=100_000).contains(&n))
        .ok_or("Invalid or excessive number of output sides")?
        - usize::from(pad);
    let root = doc.new_object_id();
    let mut kids = Vec::with_capacity(count);

    // Flatten inherited attributes before detaching pages from their original
    // parents. Every occurrence needs a distinct page ID, but streams, fonts
    // and images remain shared. No scaling, rotation or imposition here.
    for (index, &id) in pages.iter().enumerate() {
        if index % 128 == 0 && cancelled() {
            return Err("Copy preparation cancelled".into());
        }
        for key in ["MediaBox", "CropBox", "Resources", "Rotate"] {
            if !doc.get_dictionary(id)?.has(key.as_bytes()) {
                if let Some(value) =
                    crate::pdf_service::inherited_page_entry(&doc, id, key.as_bytes()).cloned()
                {
                    doc.get_dictionary_mut(id)?.set(key, value);
                }
            }
        }
        // A direct resources dictionary may contain a large font or image map.
        if let Ok(Object::Dictionary(_)) = doc.get_dictionary(id)?.get(b"Resources") {
            let resources = doc.get_dictionary_mut(id)?.remove(b"Resources").unwrap();
            let resources = doc.add_object(resources);
            doc.get_dictionary_mut(id)?.set("Resources", resources);
        }
        doc.get_dictionary_mut(id)?.set("Parent", root);
    }
    let group = if collated { pages.len() } else { sides };
    for sheet_group in pages.chunks(group) {
        for copy in 0..copies {
            for &id in sheet_group {
                if kids.len() % 128 == 0 && cancelled() {
                    return Err("Copy preparation cancelled".into());
                }
                let page = if copy == 0 {
                    id
                } else {
                    doc.add_object(doc.get_dictionary(id)?.clone())
                };
                kids.push(Object::Reference(page));
            }
            // Keep the next copy off the reverse of an odd final side.
            if duplex && sheet_group.len() % 2 == 1 && copy + 1 < copies {
                let last = doc.get_dictionary(*sheet_group.last().unwrap())?;
                let mut blank = dictionary! { "Type" => "Page", "Parent" => root, "Resources" => dictionary!{} };
                for key in ["MediaBox", "CropBox", "Rotate", "UserUnit"] {
                    if let Ok(value) = last.get(key.as_bytes()) {
                        blank.set(key, value.clone());
                    }
                }
                kids.push(Object::Reference(doc.add_object(blank)));
            }
        }
    }
    debug_assert_eq!(kids.len(), count);
    doc.objects.insert(
        root,
        dictionary! {
            "Type" => "Pages", "Kids" => kids, "Count" => count as i64
        }
        .into(),
    );
    doc.catalog_mut()?.set("Pages", root);
    if cancelled() {
        return Err("Copy preparation cancelled".into());
    }
    let output = tempfile::Builder::new().suffix(".pdf").tempfile()?;
    let (file, path) = output.into_parts();
    let mut writer = std::io::BufWriter::new(file);
    doc.save_to(&mut writer)?;
    writer.into_inner()?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::Stream;

    fn document(path: &Path, pages: u8) {
        let mut doc = Document::with_version("1.5");
        let parent = doc.new_object_id();
        let mut kids = vec![];
        for n in 1..=pages {
            let content = doc.add_object(Stream::new(dictionary! {}, vec![n]));
            let page =
                doc.add_object(dictionary! {"Type"=>"Page", "Parent"=>parent, "Contents"=>content});
            kids.push(Object::Reference(page));
        }
        doc.objects.insert(
            parent,
            dictionary! {
                "Type"=>"Pages", "Count"=>pages as i64, "Kids"=>kids,
                "MediaBox"=>vec![0.into(),0.into(),595.into(),842.into()],
                "Rotate"=>90, "Resources"=>dictionary!{}
            }
            .into(),
        );
        let root = doc.add_object(dictionary! {"Type"=>"Catalog", "Pages"=>parent});
        doc.trailer.set("Root", root);
        doc.save(path).unwrap();
    }

    #[test]
    fn repeats_sheets_in_requested_order_and_keeps_odd_duplex_sets_separate() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("spool.pdf");
        for (pages, duplex, collated, expected) in [
            (1, true, true, vec![1, 0, 1, 0, 1]),
            (2, true, true, vec![1, 2, 1, 2, 1, 2]),
            (3, false, true, vec![1, 2, 3, 1, 2, 3, 1, 2, 3]),
            (3, false, false, vec![1, 1, 1, 2, 2, 2, 3, 3, 3]),
            (3, true, true, vec![1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]),
            (3, true, false, vec![1, 2, 1, 2, 1, 2, 3, 0, 3, 0, 3]),
        ] {
            document(&input, pages);
            let original = std::fs::read(&input).unwrap();
            let output = expand(&input, 3, duplex, collated, || false).unwrap();
            let doc = Document::load(&output).unwrap();
            let mut ids = std::collections::HashSet::new();
            let actual: Vec<_> = doc
                .page_iter()
                .map(|id| {
                    assert!(ids.insert(id));
                    assert_eq!(
                        crate::pdf_service::page_dimensions(&doc, id).unwrap(),
                        (842., 595.)
                    );
                    doc.get_page_content(id)
                        .unwrap()
                        .first()
                        .copied()
                        .unwrap_or(0)
                })
                .collect();
            assert_eq!(actual, expected);
            assert_eq!(std::fs::read(&input).unwrap(), original);
            let path = output.to_path_buf();
            drop(output);
            assert!(!path.exists());
        }
        assert!(expand(&input, 3, true, true, || true).is_err());
        assert!(expand(&input, u32::MAX, true, true, || false).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn native_job_uses_only_remaining_copies_and_never_reapplies_nup() {
        use crate::native_service::{parse_options, prepare_spool, ServiceConfig};
        crate::test_history::run(|home, _| {
            let config = ServiceConfig {
                printer: "psts-dx".into(),
                paper: "A4".into(),
                duplex: "DuplexNoTumble".into(),
                port: 0,
                token: String::new(),
            };
            let path = home.join("spool.pdf");
            for expanded in [false, true] {
                document(&path, if expanded { 6 } else { 2 });
                if expanded {
                    // Write the filter preamble before lopdf calculates offsets.
                    let mut doc = Document::load(&path).unwrap();
                    doc.version.push_str("\n%%PDFTOPDFNumCopies : 1");
                    doc.save(&path).unwrap();
                }
                let job = prepare_spool(
                    &path,
                    "sample".into(),
                    "7".into(),
                    3,
                    parse_options("number-up=4 Collate=True").unwrap(),
                    &config,
                )
                .unwrap();
                let upload = SubmissionPdf::prepare(&job, || false).unwrap();
                assert_eq!(upload.path() == Path::new(&job.file_path), expanded);
                assert_eq!(Document::load(upload.path()).unwrap().get_pages().len(), 6);
            }
        });
    }
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires macOS cupsfilter and pdftoppm, no printer or server"]
    fn filtered_two_up_spool_renders_three_distinct_duplex_sheets() {
        use std::process::Command;
        let temp = tempfile::tempdir().unwrap();
        let filtered = Command::new("/usr/sbin/cupsfilter")
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .args([
                "-p",
                "resources/printatsoc.ppd",
                "-m",
                "printer/printatsoc",
                "-e",
                "-n",
                "3",
                "-o",
                "number-up=2",
                "-o",
                "sides=two-sided-long-edge",
                "../../docs/examples/print-guide.pdf",
            ])
            .output()
            .unwrap();
        assert!(filtered.status.success());
        let path = temp.path().join("spool.pdf");
        std::fs::write(&path, filtered.stdout).unwrap();
        assert_eq!(Document::load(&path).unwrap().get_pages().len(), 1);
        let upload = expand(&path, 3, true, true, || false).unwrap();
        let render = |pdf: &Path, name: &str| {
            assert!(Command::new("pdftoppm")
                .current_dir(temp.path())
                .args(["-scale-to", "400", "-gray"])
                .arg(pdf)
                .arg(name)
                .status()
                .unwrap()
                .success());
        };
        render(&path, "reference");
        render(&upload, "copy");
        let read = |name: &str| std::fs::read(temp.path().join(name)).unwrap();
        let original = read("reference-1.pgm");
        for n in [1, 3, 5] {
            assert!(read(&format!("copy-{n}.pgm")) == original);
        }
        for n in [2, 4] {
            let page = read(&format!("copy-{n}.pgm"));
            let pixels = page.splitn(4, |&byte| byte == b'\n').nth(3).unwrap();
            assert!(!pixels.is_empty() && pixels.iter().all(|&byte| byte == 255));
        }
        assert!(!temp.path().join("copy-6.pgm").exists());
    }
}
