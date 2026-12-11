import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Phone, Shield, User, UserPlus } from 'lucide-react';
import { useApp, type PasswordOtpRequestResult } from '../app/AppContext';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { BrandMark } from '../components/workspace/BrandMark';

interface LastUserHint {
  username?: string;
  userTier?: 'Admin' | 'User';
}

function readLastUser(): LastUserHint | null {
  try {
    const raw = window.localStorage.getItem('motorops_last_user');
    return raw ? (JSON.parse(raw) as LastUserHint) : null;
  } catch {
    return null;
  }
}

async function promptBrowserPasswordSave(username: string, password: string, displayName: string): Promise<void> {
  try {
    const CredCtor = (
      window as unknown as {
        PasswordCredential?: new (init: { id: string; password: string; name?: string }) => Credential;
      }
    ).PasswordCredential;
    if (CredCtor && navigator.credentials?.store) {
      const cred = new CredCtor({ id: username, password, name: displayName || username });
      await navigator.credentials.store(cred);
    }
  } catch {
    // Ignore browsers without Credential Management API support
  }
}

export const LoginPage: React.FC = () => {
  const {
    signInWithCredentials,
    registerAccount,
    requestPasswordResetOtp,
    resetPasswordWithOtp,
  } = useApp();
  const [authTab, setAuthTab] = useState<'login' | 'register' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState<PasswordOtpRequestResult | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const lastUser = useMemo(() => readLastUser(), []);
  const [accountType, setAccountType] = useState<'User' | 'Admin'>(
    () => lastUser?.userTier ?? 'User'
  );
  const typedName = name.trim();
  const activeGreetingName = typedName || lastUser?.username || '';

  const loginTitle =
    authTab === 'login'
      ? activeGreetingName
        ? `Welcome back, ${activeGreetingName}`
        : 'Welcome back'
      : authTab === 'register'
        ? typedName
          ? `Welcome, ${typedName}`
          : 'Create your account'
        : otpRequested
          ? 'Enter Verification OTP'
          : 'Reset Forgotten Password';

  const loginSubtitle = useMemo(() => {
    if (authTab === 'forgot') {
      return otpRequested
        ? `Verify the 6-digit code for ${otpRequested.maskedPhone}`
        : 'Enter your registered mobile number to receive a 6-digit OTP';
    }
    if (authTab === 'register') {
      return accountType === 'Admin'
        ? 'Create an Admin / Manager workspace account'
        : 'Create a Resident User workspace account';
    }
    return accountType === 'Admin'
      ? 'Admin / Manager access · Blocks, hardware, pumps & limits'
      : 'Resident User access · Water usage, tank level, valve & alerts';
  }, [accountType, authTab, otpRequested]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authTab === 'forgot') {
      setError('');
      if (!otpRequested) {
        if (!phoneNumber.trim()) {
          setError('Please enter your registered mobile number.');
          return;
        }
        setSubmitting(true);
        try {
          const res = await requestPasswordResetOtp({
            phoneNumber: phoneNumber.trim(),
            username: name.trim() || undefined,
            userTier: accountType,
          });
          setOtpRequested(res);
          setOtpCode('');
          setPassword('');
          setConfirmPassword('');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not send OTP.');
        } finally {
          setSubmitting(false);
        }
        return;
      }

      if (!/^\d{6}$/.test(otpCode.trim())) {
        setError('Enter the 6-digit OTP code.');
        return;
      }
      if (password.length < 4) {
        setError('New password must be at least 4 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('New passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await resetPasswordWithOtp({
          phoneNumber: phoneNumber.trim(),
          otpCode: otpCode.trim(),
          newPassword: password,
          username: name.trim() || undefined,
          userTier: accountType,
        });
        setAuthTab('login');
        setOtpRequested(null);
        setOtpCode('');
        setPassword('');
        setConfirmPassword('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'OTP verification failed.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanId = name.trim();
    if (!cleanId || !password) {
      setError('Please enter your User ID and password.');
      return;
    }
    if (authTab === 'register') {
      if (cleanId.length < 2) {
        setError('User ID must be at least 2 characters.');
        return;
      }
      if (!phoneNumber.trim()) {
        setError('Mobile number is required for OTP password recovery.');
        return;
      }
      if (password.length < 4) {
        setError('Password must be at least 4 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }
    setError('');
    setSubmitting(true);
    try {
      if (authTab === 'register') {
        const cleanDisplay = displayName.trim() || cleanId;
        await registerAccount(cleanId, password, accountType, cleanDisplay, phoneNumber.trim());
        await promptBrowserPasswordSave(cleanId, password, cleanDisplay);
      } else {
        await signInWithCredentials(cleanId, password, accountType);
        await promptBrowserPasswordSave(cleanId, password, cleanId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="gsv-bg-gradient flex min-h-[100dvh] flex-col justify-between px-4 py-8 text-[#1E2B30]">
      <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="overflow-hidden rounded-2xl border border-[#C8DFBD] bg-gradient-to-b from-white via-[#FCFDFB] to-[#F3F9F0] shadow-[0_12px_32px_rgba(38,52,58,0.09)]"
        >
          {/* Highlighted Brand Header Bar */}
          <div className="flex items-center justify-between border-b border-[#DCE9D6] bg-gradient-to-r from-[#EBF5E6] via-[#F4FAF0] to-white px-6 py-4">
            <BrandMark size="lg" />
            <InfoTip
              align="right"
              title="MotorOps Accounts"
              content="Create an account with your mobile number so you can reset a forgotten password via 6-digit OTP."
            />
          </div>

          <div className="p-6">
            {authTab === 'forgot' ? (
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  setOtpRequested(null);
                  setOtpCode('');
                  setError('');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2D6E15] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Sign In
              </button>
            ) : (
              /* Sign In / Create Account Tabs */
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#D4E2CE] bg-[#F2F7F0] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setError('');
                  }}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-all ${
                    authTab === 'login'
                      ? 'bg-gradient-to-b from-white to-[#F7FBF5] text-[#1E2B30] shadow-xs border border-[#C8DFBD]'
                      : 'text-[#66756F] hover:text-[#1E2B30]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setError('');
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold transition-all ${
                    authTab === 'register'
                      ? 'bg-gradient-to-b from-white to-[#F7FBF5] text-[#1E2B30] shadow-xs border border-[#C8DFBD]'
                      : 'text-[#66756F] hover:text-[#1E2B30]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5 text-[#4E9B2A]" />
                  Create Account
                </button>
              </div>
            )}

            <div className="mt-4">
              <h1 className="text-lg font-extrabold tracking-tight text-[#142611]">
                {loginTitle}
              </h1>
              <p className="mt-0.5 text-xs font-medium text-[#55685C]">{loginSubtitle}</p>
            </div>

            <form method="post" action="#" onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              <div>
                <span className="block text-xs font-medium text-[#1E2B30]">Account Role</span>
                <div className="mt-1 grid grid-cols-2 gap-2 rounded-lg border border-[#D4E2CE] bg-[#F2F7F0] p-1">
                  <button
                    type="button"
                    onClick={() => setAccountType('User')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                      accountType === 'User'
                        ? 'bg-white text-[#1E2B30] shadow-xs border border-[#C8DFBD]'
                        : 'text-[#66756F] hover:text-[#1E2B30]'
                    }`}
                  >
                    <User className="h-3.5 w-3.5 text-[#4E9B2A]" />
                    Resident User
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountType('Admin')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                      accountType === 'Admin'
                        ? 'bg-white text-[#1E2B30] shadow-xs border border-[#C8DFBD]'
                        : 'text-[#66756F] hover:text-[#1E2B30]'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5 text-[#D1602D]" />
                    Admin / Manager
                  </button>
                </div>
                <p className="mt-1.5 rounded-md border border-[#E4EDE0] bg-[#F7FBF5] px-2.5 py-1.5 text-[11px] leading-snug text-[#4E6155]">
                  {accountType === 'Admin'
                    ? 'Manage apartment blocks, ESP32 hardware pairing, pumps, limits, schedules & firmware updates.'
                    : 'View your house water usage, tank level, valve ON/OFF toggle, alerts & reports.'}
                </p>
              </div>

              {authTab !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="login-name" className="block text-xs font-medium text-[#1E2B30]">
                      User ID
                    </label>
                    {authTab === 'login' && lastUser?.username && !name && (
                      <button
                        type="button"
                        onClick={() => {
                          setName(lastUser.username ?? '');
                          if (lastUser.userTier) setAccountType(lastUser.userTier);
                        }}
                        className="text-[11px] font-medium text-[#2D6E15] hover:underline"
                      >
                        Use {lastUser.username}
                      </button>
                    )}
                  </div>
                  <div className="relative mt-1">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                    <input
                      id="login-name"
                      name="username"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Enter User ID (min 2 chars)"
                      autoComplete="username"
                      required
                      className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {authTab === 'register' && (
                <>
                  <div>
                    <label htmlFor="login-display-name" className="block text-xs font-medium text-[#1E2B30]">
                      Display Name <span className="font-normal text-[#74817B]">(optional)</span>
                    </label>
                    <div className="relative mt-1">
                      <UserPlus className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                      <input
                        id="login-display-name"
                        name="name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="e.g. Dr. Ramesh / Operator"
                        autoComplete="name"
                        className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-phone" className="block text-xs font-medium text-[#1E2B30]">
                      Mobile Number <span className="font-normal text-[#74817B]">(for password OTP)</span>
                    </label>
                    <div className="relative mt-1">
                      <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                      <input
                        id="login-phone"
                        name="tel"
                        type="tel"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="e.g. +91 98765 43210"
                        autoComplete="tel"
                        required
                        className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              )}

              {authTab === 'forgot' && (
                <>
                  <div>
                    <label htmlFor="forgot-phone" className="block text-xs font-medium text-[#1E2B30]">
                      Registered Mobile Number
                    </label>
                    <div className="relative mt-1">
                      <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                      <input
                        id="forgot-phone"
                        name="tel"
                        type="tel"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="e.g. +91 98765 43210"
                        autoComplete="tel"
                        disabled={Boolean(otpRequested)}
                        required
                        className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none disabled:bg-[#F4F7F3]"
                      />
                    </div>
                  </div>

                  {!otpRequested && (
                    <div>
                      <label htmlFor="forgot-user" className="block text-xs font-medium text-[#1E2B30]">
                        User ID <span className="font-normal text-[#74817B]">(optional unless shared phone)</span>
                      </label>
                      <div className="relative mt-1">
                        <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                        <input
                          id="forgot-user"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Optional User ID or email"
                          className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {otpRequested && (
                    <>
                      <div
                        className={`rounded-lg border px-3 py-2 text-[11px] ${
                          otpRequested.deliveryMode === 'SMS_SENT'
                            ? 'border-[#C8DFBD] bg-[#F2F9EE] text-[#225112]'
                            : 'border-[#F2D59B] bg-[#FFF8E6] text-[#805500]'
                        }`}
                      >
                        <p className="font-semibold">{otpRequested.message}</p>
                        {otpRequested.devOtp && (
                          <p className="mt-1 font-mono text-xs font-bold">
                            Localhost Verification OTP: {otpRequested.devOtp}
                          </p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between">
                          <label htmlFor="forgot-otp" className="block text-xs font-medium text-[#1E2B30]">
                            6-Digit OTP Code
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setOtpRequested(null);
                              setOtpCode('');
                              setError('');
                            }}
                            className="text-[11px] font-medium text-[#2D6E15] hover:underline"
                          >
                            Change number / Resend
                          </button>
                        </div>
                        <div className="relative mt-1">
                          <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                          <input
                            id="forgot-otp"
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="Enter 6-digit OTP"
                            required
                            className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 font-mono text-xs tracking-widest text-[#1E2B30] placeholder:tracking-normal placeholder:font-sans placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              {(authTab !== 'forgot' || otpRequested) && (
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-medium text-[#1E2B30]"
                    >
                      {authTab === 'forgot' ? 'New Password' : 'Password'}
                    </label>
                    {authTab === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthTab('forgot');
                          setOtpRequested(null);
                          setOtpCode('');
                          setPassword('');
                          setConfirmPassword('');
                          setError('');
                        }}
                        className="text-[11px] font-medium text-[#2D6E15] hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative mt-1">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        authTab === 'login'
                          ? 'Enter password'
                          : 'Create password (min 4 chars)'
                      }
                      autoComplete={authTab === 'login' ? 'current-password' : 'new-password'}
                      required
                      className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-9 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#1E2B30]"
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              )}

              {(authTab === 'register' || (authTab === 'forgot' && otpRequested)) && (
                <div>
                  <label
                    htmlFor="login-confirm-password"
                    className="block text-xs font-medium text-[#1E2B30]"
                  >
                    {authTab === 'forgot' ? 'Confirm New Password' : 'Confirm Password'}
                  </label>
                  <div className="relative mt-1">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                    <input
                      id="login-confirm-password"
                      name="confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                      required
                      className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-9 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#1E2B30]"
                    >
                      {showConfirmPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                  {error}
                </div>
              )}

              <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
                {submitting
                  ? authTab === 'register'
                    ? 'Creating account…'
                    : authTab === 'forgot'
                      ? otpRequested
                        ? 'Resetting password…'
                        : 'Sending OTP…'
                      : 'Signing in…'
                  : authTab === 'login'
                    ? 'Sign In'
                    : authTab === 'register'
                      ? 'Create Account & Sign In'
                      : otpRequested
                        ? 'Verify OTP & Reset Password'
                        : 'Send 6-Digit Reset OTP'}
              </Button>
            </form>
          </div>
        </motion.div>
      </div>

      <p className="text-center text-[11px] text-[#66756F]">
        MotorOps · GSV Electrical Enterprises
      </p>
    </div>
  );
};
