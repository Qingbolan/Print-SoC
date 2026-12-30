import type { ComponentProps } from 'react'
import { Document, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'

export { Page } from 'react-pdf'

pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs'

// A PDF can embed its glyphs yet still need an external character map. Resolve
// these on the webview thread so packaged apps can use Tauri's local protocol.
const options = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  useWorkerFetch: false,
}

export function PdfDocument(props: Omit<ComponentProps<typeof Document>, 'options'>) {
  return <Document {...props} options={options} />
}
