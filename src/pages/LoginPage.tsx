import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, Shield, ShieldCheck, User, UserPlus, Zap } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Button } from '../components/ui/Button';
import { BrandMark } from '../components/workspace/BrandMark';

export const LoginPage: React.FC = () => {
  const { signInWithCredentials, registerAccount } = useApp();
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [accountType, setAccountType] = useState<'User' | 'Admin'>('User');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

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

  const handleQuickDemo = async (tier: 'User' | 'Admin') => {
    setError('');
    setSubmitting(true);
    try {
      if (tier === 'Admin') {
        await signInWithCredentials('manager', 'admin123');
      } else {
        await signInWithCredentials('resident', 'user123');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="gsv-bg-gradient flex min-h-[100dvh] flex-col justify-between px-4 py-8 text-[#26343A]">
      <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-xl border border-[#DCE5DA] bg-white p-6 shadow-sm"
        >
          {/* Uploaded Shield Logo Header */}
          <div className="flex items-center justify-between border-b border-[#EEF2EE] pb-4">
            <BrandMark size="lg" />
            <span className="rounded border border-[#C8DFBD] bg-[#EAF4E4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#3C7B1F]">
              JWT + SCRYPT
            </span>
          </div>

          {/* Sign In / Create Account Tabs */}
          <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-[#DCE3DD] bg-[#F6F8F6] p-1">
            <button
              type="button"
              onClick={() => {
                setAuthTab('login');
                setError('');
              }}
              className={`rounded-md py-1.5 text-xs font-semibold transition-all ${
                authTab === 'login'
                  ? 'bg-white text-[#26343A] shadow-xs border border-[#C8DFBD]'
                  : 'text-[#74817B] hover:text-[#26343A]'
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
                  ? 'bg-white text-[#26343A] shadow-xs border border-[#C8DFBD]'
                  : 'text-[#74817B] hover:text-[#26343A]'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Create Account
            </button>
          </div>

          <div className="mt-4">
            <h1 className="text-base font-semibold text-[#26343A]">
              {authTab === 'login' ? 'Sign in to MotorOps' : 'Create MotorOps Account'}
            </h1>
            <p className="mt-1 text-xs text-[#74817B]">
              Manage apartment block water tanks, scheduled valves, house consumption limits, and
              ESP32 pump controls.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            {authTab === 'register' && (
              <div>
                <span className="block text-xs font-medium text-[#26343A]">Account Role</span>
                <div className="mt-1 grid grid-cols-2 gap-2 rounded-lg border border-[#DCE3DD] bg-[#F6F8F6] p-1">
                  <button
                    type="button"
                    onClick={() => setAccountType('User')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                      accountType === 'User'
                        ? 'bg-white text-[#26343A] shadow-xs border border-[#C8DFBD]'
                        : 'text-[#74817B] hover:text-[#26343A]'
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
                        ? 'bg-white text-[#26343A] shadow-xs border border-[#C8DFBD]'
                        : 'text-[#74817B] hover:text-[#26343A]'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5 text-[#D1602D]" />
                    Admin / Manager
                  </button>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="login-name" className="block text-xs font-medium text-[#26343A]">
                Username
              </label>
              <div className="relative mt-1">
                <User className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#74817B]" />
                <input
                  id="login-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={authTab === 'login' ? 'resident or manager' : 'Choose a username'}
                  autoComplete="username"
                  className="h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-[#26343A]"
              >
                Password
              </label>
              <div className="relative mt-1">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#74817B]" />
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password (min 4 chars)"
                  autoComplete={authTab === 'login' ? 'current-password' : 'new-password'}
                  className="h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                {error}
              </div>
            )}

            <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
              {submitting
                ? 'Authenticating…'
                : authTab === 'login'
                  ? 'Sign In'
                  : 'Create Account & Sign In'}
            </Button>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => void handleQuickDemo('User')}
                className="w-full"
              >
                Demo: Normal User
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => void handleQuickDemo('Admin')}
                className="w-full"
              >
                Demo: Admin
              </Button>
            </div>
          </form>

          <div className="mt-4 flex items-center justify-between rounded-md border border-[#FCEFE8] bg-[#FCEFE8]/60 px-3 py-2 text-[11px] text-[#8A3B1B]">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Zap className="h-3.5 w-3.5 text-[#D1602D]" />
              resident/user123 · manager/admin123
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[10px]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4E9B2A]" />
              VERIFIED
            </span>
          </div>
        </motion.div>
      </div>

      <p className="text-center text-[11px] text-[#74817B]">
        MotorOps · GSV Electrical Enterprises
      </p>
    </div>
  );
};
