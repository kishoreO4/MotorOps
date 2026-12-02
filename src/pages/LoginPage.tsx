import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, Play, Shield, User, UserPlus } from 'lucide-react';
import { useApp } from '../app/AppContext';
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

export const LoginPage: React.FC = () => {
  const { signInWithCredentials, registerAccount } = useApp();
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [accountType, setAccountType] = useState<'User' | 'Admin'>('User');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const lastUser = useMemo(() => readLastUser(), []);
  const typedName = name.trim();
  const activeGreetingName = typedName || lastUser?.username || '';

  const loginTitle =
    authTab === 'login'
      ? activeGreetingName
        ? `Welcome back, ${activeGreetingName}`
        : 'Welcome back'
      : typedName
        ? `Welcome, ${typedName}`
        : 'Create your account';

  const loginSubtitle = useMemo(() => {
    if (authTab === 'register') {
      return accountType === 'Admin'
        ? 'Setting up an Admin / Manager workspace account'
        : 'Setting up a Normal User workspace account';
    }
    const lower = activeGreetingName.toLowerCase();
    if (lower === 'manager' || (!typedName && lastUser?.userTier === 'Admin')) {
      return 'Admin / Manager access · Apartment water & pump control';
    }
    if (lower === 'resident' || (!typedName && lastUser?.userTier === 'User')) {
      return 'Operator access · Apartment water & pump control';
    }
    if (typedName) {
      return `Signing in as ${typedName} · MotorOps workspace`;
    }
    return 'Apartment water level & pump control';
  }, [accountType, activeGreetingName, authTab, lastUser?.userTier, typedName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password.trim()) {
      setError('Please enter your name and password.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      if (authTab === 'register') {
        await registerAccount(name.trim(), password, accountType);
      } else {
        await signInWithCredentials(name.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async () => {
    setError('');
    setSubmitting(true);
    try {
      await signInWithCredentials('manager', 'admin123');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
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
              content="Sign in with your account or switch to Create Account to register a new operator or administrator."
            />
          </div>

          <div className="p-6">
            {/* Sign In / Create Account Tabs */}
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

            <div className="mt-4">
              <h1 className="text-lg font-extrabold tracking-tight text-[#142611]">
                {loginTitle}
              </h1>
              <p className="mt-0.5 text-xs font-medium text-[#55685C]">{loginSubtitle}</p>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              {authTab === 'register' && (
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
                      Normal User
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
                </div>
              )}

              <div>
                <label htmlFor="login-name" className="block text-xs font-medium text-[#1E2B30]">
                  Username
                </label>
                <div className="relative mt-1">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                  <input
                    id="login-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter username"
                    autoComplete="username"
                    className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-[#1E2B30]"
                >
                  Password
                </label>
                <div className="relative mt-1">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete={authTab === 'login' ? 'current-password' : 'new-password'}
                    className="h-9 w-full rounded-lg border border-[#D4E2CE] bg-white pl-8 pr-3 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                  {error}
                </div>
              )}

              <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
                {submitting
                  ? 'Signing in…'
                  : authTab === 'login'
                    ? 'Sign In'
                    : 'Create Account & Sign In'}
              </Button>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => void handleDemoLogin()}
                className="w-full"
              >
                <Play className="h-3.5 w-3.5 text-[#4E9B2A]" />
                Demo Login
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
