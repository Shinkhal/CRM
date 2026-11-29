import { useState } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../context/authContext.js';
import { toast } from 'react-toastify';
import {
  Building2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { CONTACT_SALES_HREF, SALES_EMAIL } from '../config/sales.js';

const ERROR_MESSAGES = {
  contact_sales:
    'Self-serve sign-up is closed. Contact our sales team and we will provision your workspace.',
  workspace_suspended:
    'This workspace is suspended. Please contact your administrator or our support team.',
  account_inactive: 'This account is inactive. Please contact your administrator.',
  oauth_failed: 'Google sign-in could not be completed. Please try again.',
  no_email: 'Google did not return an email address. Please try again.',
  invite_mismatch: 'Sign in with the email address that received the invitation.',
  invalid_invite: 'That invitation is no longer valid. Ask your administrator for a new one.',
  business_not_found: 'The invited workspace no longer exists. Please contact support.',
  session_failed: 'Your session could not be established. Please sign in again.',
};

const AuthPage = () => {
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchParams] = useSearchParams();

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/home';

  const [loginData, setLoginData] = useState({ email: '', password: '' });

  const queryError = ERROR_MESSAGES[searchParams.get('error')] || '';
  const visibleError = error || queryError;

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const data = await login(loginData.email, loginData.password);
      toast.success('Welcome back!');
      navigate(data?.user?.isPlatformAdmin ? '/platform' : from, { replace: true });
    } catch (err) {
      console.error('Login error:', err);
      setError(err.response?.data?.message || 'Invalid email or password');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    window.location.href = `${import.meta.env.VITE_BACKEND_URL}/auth/google`;
  };

  return (
    <div className="min-h-screen bg-[#F6F7FA] flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden font-sans">
      {/* Subtle physical millimeter grid pattern background */}
      <div
        className="absolute inset-0 pointer-events-none opacity-40"
        style={{
          backgroundImage: 'radial-gradient(#CBD2DF 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* Brand Header */}
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center relative z-10">
        <Link to="/" className="inline-flex items-center gap-3 group">
          <div
            className="w-12 h-12 rounded-2xl bg-white border border-[#E2E6EE] shadow-xs flex items-center justify-center text-[#181E29] group-hover:scale-105 transition-transform"
            style={{ boxShadow: '0 1px 2px rgba(15,23,42,0.06), inset 0 1px 0 #FFF' }}
          >
            <Building2 className="w-7 h-7 text-[#181E29]" />
          </div>
          <span className="font-heading text-2xl font-black text-[#111827] tracking-tight">
            Nexus
          </span>
        </Link>
        <p className="mt-2 text-xs font-medium text-[#6B7280]">Workspace Access</p>
      </div>

      {/* Auth Card */}
      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4 sm:px-0">
        <div className="skeuo-plate p-6 sm:p-8 bg-white border border-[#E2E6EE]">
          <div className="mb-6">
            <h1 className="text-lg font-bold text-[#111827] tracking-tight">Sign in</h1>
            <p className="mt-1 text-xs text-[#6B7280]">
              Use the account your organization administrator created for you.
            </p>
          </div>

          {visibleError && (
            <div className="mb-5 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-700 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{visibleError}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#374151] uppercase tracking-wider mb-1.5 font-mono">
                Work Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-3" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="name@company.com"
                  value={loginData.email}
                  onChange={(e) => setLoginData({ ...loginData, email: e.target.value })}
                  className="w-full pl-10 pr-4 py-2.5 skeuo-well bg-[#EEF1F6] border border-[#CBD2DF] rounded-xl text-sm text-[#111827] placeholder-[#9CA3AF] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#181E29]/20 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#374151] uppercase tracking-wider mb-1.5 font-mono">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-3" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={loginData.password}
                  onChange={(e) => setLoginData({ ...loginData, password: e.target.value })}
                  className="w-full pl-10 pr-10 py-2.5 skeuo-well bg-[#EEF1F6] border border-[#CBD2DF] rounded-xl text-sm text-[#111827] placeholder-[#9CA3AF] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#181E29]/20 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-[#9CA3AF] hover:text-[#4B5563] absolute right-3.5 top-3"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="skeuo-button-dark w-full mt-2 py-3 px-4 text-sm font-bold gap-2 disabled:opacity-50"
            >
              <span>{loading ? 'Authenticating...' : 'Sign In to Workspace'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Social Google Divider */}
          <div className="my-5 flex items-center">
            <div className="flex-1 border-t border-[#E2E6EE]" />
            <span className="px-3 text-[10px] text-[#9CA3AF] font-bold uppercase tracking-wider font-mono">
              Or continue with
            </span>
            <div className="flex-1 border-t border-[#E2E6EE]" />
          </div>

          <button
            type="button"
            onClick={handleGoogleLogin}
            className="skeuo-button w-full py-2.5 px-4 text-xs font-semibold gap-2.5"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>Google Account</span>
          </button>

          {/* Sales-assisted onboarding */}
          <div className="mt-6 pt-5 border-t border-[#E2E6EE]">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#6B7280] uppercase tracking-wider mb-2.5 font-mono">
              <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Need a workspace?</span>
            </div>
            <p className="text-xs text-[#4B5563] leading-relaxed">
              Nexus is provisioned by our team so every organization starts with the
              right plan, modules and security review. Contact sales at{' '}
              <a href={CONTACT_SALES_HREF} className="font-semibold text-[#1D4ED8] hover:underline">
                {SALES_EMAIL}
              </a>
              .
            </p>
            <div className="mt-3 flex items-center gap-1.5 text-[11px] text-[#6B7280]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Invited by a teammate? Use the link in your invitation email.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
