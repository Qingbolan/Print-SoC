import { savedAccountConfig } from '@/lib/credentials'
import type { SSHConfig } from '@/types/printer'
import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BrandLogo } from '@/components/common/brand'
import { Surface } from '@/components/ui/surface'
import { useSSHConnection } from '@/hooks/useSSHConnection'
import { usePrinterStore } from '@/store/printer-store'
import { toast } from 'sonner'
import { motion, AnimatePresence } from 'framer-motion'
import { Loader2, ChevronRight, GraduationCap, Briefcase } from 'lucide-react'

// Helper to hide splash screen
const hideSplash = () => {
  const win = window as unknown as { hideSplash?: () => void }
  win.hideSplash?.()
}

export default function LoginPage() {
  const navigate = useNavigate()
  const { savedCredentials, setSavedCredentials, setConnectedSession } = usePrinterStore()
  const { connect, isConnecting } = useSSHConnection()

  const [step, setStep] = useState<'welcome' | 'server' | 'credentials'>('welcome')
  const [serverType, setServerType] = useState<'stu' | 'stf' | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submission = useRef(false)
  const [autoLoginAttempted, setAutoLoginAttempted] = useState(false)

  const profile = savedCredentials?.serverType === serverType && savedCredentials?.username === username.trim()
    ? savedCredentials : null
  const canUseSavedPassword = Boolean(rememberMe && profile && profile.passwordSaved !== false)
  const endpoint = profile ? savedAccountConfig(profile) : {
    host: `${serverType}.comp.nus.edu.sg`, port: 22, username: username.trim(),
  }

  const performLogin = async (config: SSHConfig) => {
    if (import.meta.env.VITE_DEBUG_OFFLINE === 'true') {
      toast.info('Debug Mode: Skipping SSH connection')
      setConnectedSession(config)
      if (rememberMe && serverType) {
        setSavedCredentials({ serverType, username: config.username, rememberMe: true, passwordSaved: false })
      } else {
        setSavedCredentials(null)
      }
    } else {
      const result = await connect(config, rememberMe)
      if (!result.success) {
        toast.error(result.error)
        return
      }
      if (result.warning) toast.error(`Connected, but password storage failed: ${result.warning}`)
      else toast.success(`Connected to ${config.host}`)
    }
    setPassword('')
    hideSplash()
    navigate('/home')
  }

  // Restore identity only; the backend reads the saved password when Connect is pressed.
  useEffect(() => {
    if (savedCredentials && !autoLoginAttempted) {
      // Never retrieve the saved password into the webview.
      setAutoLoginAttempted(true)
      setServerType(savedCredentials.serverType)
      setUsername(savedCredentials.username)
      setPassword('')
      setRememberMe(savedCredentials.rememberMe)
      setStep('credentials')
      if (savedCredentials.passwordSaved === false || !savedCredentials.rememberMe) toast.info('Saved account loaded. Enter your password to connect.')
      hideSplash() // Show login form
    } else if (!savedCredentials && !autoLoginAttempted) {
      // No saved credentials - show welcome screen
      setAutoLoginAttempted(true)
      hideSplash() // Show welcome screen
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCredentials, autoLoginAttempted])

  const handleConnect = async () => {
    if (submission.current || !username.trim() || (!password && !canUseSavedPassword) || !serverType) return

    const config: SSHConfig = {
      ...endpoint,
      auth_type: password ? { type: 'Password', password } : { type: 'StoredPassword' },
    }
    submission.current = true
    setSubmitting(true)
    try {
      await performLogin(config)
    } finally {
      submission.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="relative grid min-h-full grid-cols-12 items-center p-4 sm:p-6">
      {/* Optimized animated background - Removed, using App.tsx background */}

      <AnimatePresence mode="wait">
        {/* Welcome Step */}
        {step === 'welcome' && (
          <motion.div
            key="welcome"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="relative z-10 col-span-12 space-y-7 text-center md:col-span-8 md:col-start-3 xl:col-span-6 xl:col-start-4"
            role="main"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.4 }}
              className="space-y-4"
            >
              <BrandLogo
                className="mx-auto w-fit"
                iconClassName="h-12 w-12"
                showName={false}
              />
              <h1 className="text-lg font-semibold tracking-normal text-white">
                Print<span className="text-[var(--brand-orange)]">@</span>SoC
              </h1>
              <p className="text-sm text-white/80">
                NUS School of Computing Printing Service
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6 }}
            >
              <Button
                size="lg"
                className="h-10 rounded-md bg-primary px-7 text-sm text-white hover:bg-[var(--primary-hover)]"
                onClick={() => setStep('server')}
                aria-label="Get started with setup"
              >
                Get Started
                <ChevronRight className="ml-2 w-5 h-5" aria-hidden="true" />
              </Button>
            </motion.div>
          </motion.div>
        )}

        {/* Server Selection Step */}
        {step === 'server' && (
          <motion.div
            key="server"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="relative z-10 col-span-12 md:col-span-8 md:col-start-3 xl:col-span-6 xl:col-start-4"
            role="main"
          >
            <Surface className="p-5 sm:p-8">
              <div className="mb-5 text-center sm:mb-8">
                <h2 className="mb-2 text-lg font-semibold text-foreground">Choose your server</h2>
                <p className="text-muted-foreground">Select your NUS SoC account type</p>
              </div>

              <div className="mb-4 grid grid-cols-1 gap-3 sm:mb-8 sm:grid-cols-2 sm:gap-4" role="group" aria-label="Server selection">
                <motion.button
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setPassword('')
                    setServerType('stu')
                    setStep('credentials')
                  }}
                  className="group rounded-lg bg-muted/55 p-4 transition-colors duration-150 hover:bg-primary/7 sm:p-6"
                  aria-label="Select student server: stu.comp.nus.edu.sg"
                >
                  <GraduationCap className="mx-auto mb-3 h-9 w-9 text-primary sm:mb-4" aria-hidden="true" />
                  <div className="mb-1 text-lg font-semibold text-foreground">Student</div>
                  <div className="text-sm text-muted-foreground">stu.comp.nus.edu.sg</div>
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setPassword('')
                    setServerType('stf')
                    setStep('credentials')
                  }}
                  className="group rounded-lg bg-muted/55 p-4 transition-colors duration-150 hover:bg-primary/7 sm:p-6"
                  aria-label="Select staff server: stf.comp.nus.edu.sg"
                >
                  <Briefcase className="mx-auto mb-3 h-9 w-9 text-primary sm:mb-4" aria-hidden="true" />
                  <div className="mb-1 text-lg font-semibold text-foreground">Staff</div>
                  <div className="text-sm text-muted-foreground">stf.comp.nus.edu.sg</div>
                </motion.button>
              </div>

              <Button
                variant="ghost"
                className="w-full text-muted-foreground hover:text-foreground"
                onClick={() => setStep('welcome')}
                aria-label="Go back to welcome screen"
              >
                Back
              </Button>
            </Surface>
          </motion.div>
        )}

        {/* Credentials Step */}
        {step === 'credentials' && serverType && (
          <motion.div
            key="credentials"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="relative z-10 col-span-12 sm:col-span-8 sm:col-start-3 lg:col-span-4 lg:col-start-5"
            role="main"
          >
            <Surface className="p-5 sm:p-8">
              <div className="mb-5 text-center sm:mb-8">
                <h2 className="mb-2 text-lg font-semibold text-foreground">
                  Sign in to {serverType.toUpperCase()}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {endpoint.host}{endpoint.port !== 22 && `:${endpoint.port}`}
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleConnect()
                }}
                className="space-y-4 sm:space-y-6"
                aria-label="SSH connection form"
              >
                <div className="space-y-2">
                  <label htmlFor="username" className="text-sm font-medium text-foreground">
                    SoC Unix username
                  </label>
                  <Input
                    id="username"
                    type="text"
                    placeholder="Your SoC Unix username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value)
                      setPassword('')
                    }}
                    className="h-10 text-sm"
                    autoFocus
                    autoComplete="username"
                    required
                    aria-required="true"
                  />
                </div>

                <div className="space-y-2">
                  <label htmlFor="password" className="text-sm font-medium text-foreground">
                    SoC Unix password
                  </label>
                  <Input
                    id="password"
                    type="password"
                    placeholder={canUseSavedPassword ? "Leave blank to use the system password store" : "Enter your password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-10 text-sm"
                    autoComplete="current-password"
                    required={!canUseSavedPassword}
                    aria-required={!canUseSavedPassword}
                  />
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    id="remember-me"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-primary focus:ring-primary focus:ring-offset-0"
                  />
                  <label htmlFor="remember-me" className="cursor-pointer text-sm text-foreground">
                    Save and reuse password securely
                  </label>
                </div>

                <p className="text-xs text-muted-foreground">
                  Optional. Enter your password each time or save it in secure device storage. Clear the account or log out to remove the saved password.
                </p>

                <Button
                  type="submit"
                  className="h-10 w-full bg-primary text-sm text-white hover:bg-[var(--primary-hover)]"
                  disabled={submitting || isConnecting || !username.trim() || (!password && !canUseSavedPassword)}
                  aria-label={isConnecting ? 'Connecting to server' : 'Connect to server'}
                >
                  {isConnecting ? (
                    <>
                      <Loader2 className="w-5 h-5 mr-2 animate-spin" aria-hidden="true" />
                      Connecting...
                    </>
                  ) : (
                    'Connect'
                  )}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-muted-foreground hover:text-foreground"
                  onClick={() => setStep('server')}
                  aria-label="Go back to server selection"
                >
                  Back
                </Button>
              </form>
            </Surface>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-screen loading overlay when connecting */}
      <AnimatePresence>
        {isConnecting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95"
          >
            <motion.div
              className="mb-6 flex size-24 items-center justify-center rounded-md bg-primary"
              animate={{ scale: [1, 1.05, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
            >
              <img src="/logo-mark-white.png" alt="Print@SoC" className="size-full object-contain" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
