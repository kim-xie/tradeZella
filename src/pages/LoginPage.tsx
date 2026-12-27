import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Button from '../components/common/Button';
import axios from 'axios';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { SERVER_BASE_URL as API_BASE_URL } from '../services/api';

const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [statusHint, setStatusHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const resolveLoginError = (err: any): string => {
    const status = err?.response?.status;
    const serverMessage = err?.response?.data?.message;
    const validationErrors = err?.response?.data?.errors;

    if (status === 401 || serverMessage === 'Invalid credentials') {
      return '邮箱或密码错误，请检查后重试。';
    }
    if (Array.isArray(validationErrors) && validationErrors.length > 0) {
      return validationErrors.map((e: any) => e.msg || e.message).filter(Boolean).join('；') || '请检查输入的邮箱与密码格式。';
    }
    if (status && status >= 502) {
      return '后端服务正在唤醒或暂时不可用，请 10 秒后重试。';
    }
    if (serverMessage) {
      return serverMessage;
    }
    if (err?.code === 'ECONNABORTED') {
      return '连接超时（后端可能正在冷启动唤醒中），请再次点击登录重试。';
    }
    return '网络连接失败，无法连接到服务器，请检查网络或稍后重试。';
  };

  const handleSignIn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('请输入邮箱地址和登录密码。');
      return;
    }

    setLoading(true);
    setError('');
    setStatusHint('');

    const slowTimer = window.setTimeout(() => {
      setStatusHint('正在连接服务器（首次访问可能需唤醒后端服务，约 10–30 秒）...');
    }, 3000);

    const requestLogin = () =>
      axios.post(
        `${API_BASE_URL}/api/auth/login`,
        { email: trimmedEmail, password },
        { timeout: 30000 }
      );

    try {
      let response;
      try {
        response = await requestLogin();
      } catch (firstErr: any) {
        const status = firstErr?.response?.status;
        const isTransient =
          !firstErr?.response ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          firstErr?.code === 'ECONNABORTED';

        if (!isTransient) {
          throw firstErr;
        }

        // Render 免费实例冷启动期间首次请求可能超时/502，短暂等待后自动重试一次
        setStatusHint('后端服务唤醒中，正在自动重试登录...');
        await new Promise((resolve) => setTimeout(resolve, 1500));
        response = await requestLogin();
      }

      const token = response.data?.data?.token || response.data?.token;
      if (!token) {
        throw new Error('登录响应缺少凭证，请稍后重试。');
      }
      localStorage.setItem('token', token);
      window.dispatchEvent(new Event('auth-change'));

      const redirect = searchParams.get('redirect');
      const safeRedirect = redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/';
      navigate(safeRedirect);
    } catch (err: any) {
      setError(resolveLoginError(err));
    } finally {
      window.clearTimeout(slowTimer);
      setLoading(false);
      setStatusHint('');
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <h2 className="mt-6 text-center text-3xl font-extrabold text-gray-900 dark:text-white">
          登录 TradeZen 交易管理终端
        </h2>
        <p className="mt-2 text-center text-sm text-gray-600 dark:text-gray-400">
          还没有账号？{' '}
          <Link to="/signup" className="font-medium text-purple-600 hover:text-purple-500">
            免费注册开始体验
          </Link>
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white dark:bg-gray-800 py-8 px-4 shadow sm:rounded-lg sm:px-10">
          <form className="space-y-6" onSubmit={handleSignIn}>
            {error && <p className="text-red-500 text-sm text-center">{error}</p>}
            {statusHint && <p className="text-purple-600 dark:text-purple-400 text-xs text-center">{statusHint}</p>}
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                邮箱地址
              </label>
              <div className="mt-1">
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="yourname@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-purple-500 focus:border-purple-500 sm:text-sm dark:bg-gray-700 dark:border-gray-600 dark:placeholder-gray-400 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300"
              >
                登录密码
              </label>
              <div className="mt-1 relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  placeholder="请输入您的登录密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-purple-500 focus:border-purple-500 sm:text-sm dark:bg-gray-700 dark:border-gray-600 dark:placeholder-gray-400 dark:text-white"
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 pr-3 flex items-center"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5 text-gray-400" />
                  ) : (
                    <Eye className="h-5 w-5 text-gray-400" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <input
                  id="remember-me"
                  name="remember-me"
                  type="checkbox"
                  className="h-4 w-4 text-purple-600 focus:ring-purple-500 border-gray-300 rounded"
                />
                <label htmlFor="remember-me" className="ml-2 block text-sm text-gray-900 dark:text-gray-300">
                  记住登录状态
                </label>
              </div>

              <div className="text-sm">
                <Link to="/forgot-password" className="font-medium text-purple-600 hover:text-purple-500">
                  忘记密码？
                </Link>
              </div>
            </div>

            <div>
              <Button type="submit" variant="gradient" className="w-full py-2.5 font-bold" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    登录中...
                  </>
                ) : (
                  '立即登录'
                )}
              </Button>
            </div>
            <div className="mt-6">
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-300 dark:border-gray-600" />
                </div>
                <div className="relative flex justify-center text-sm">
                  <span className="px-2 bg-white dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                    或者使用第三方账号
                  </span>
                </div>
              </div>

              <div className="mt-6">
                <a
                  href={`${API_BASE_URL}/api/auth/google`}
                  className="w-full inline-flex justify-center py-2 px-4 border border-gray-300 rounded-md shadow-sm bg-white text-sm font-medium text-gray-500 hover:bg-gray-50 dark:bg-gray-700 dark:border-gray-600 dark:hover:bg-gray-600"
                >
                  <svg className="w-5 h-5" aria-hidden="true" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 0C4.477 0 0 4.477 0 10c0 4.418 3.582 8.097 8.097 9.872V14.28H5.64v-3.56h2.457v-2.66c0-2.43 1.45-3.778 3.655-3.778 1.045 0 2.115.197 2.115.197v3.08h-1.54c-1.18 0-1.54.72-1.54 1.47v1.84h3.4l-.54 3.56h-2.86v5.592C16.418 18.097 20 14.418 20 10c0-5.523-4.477-10-10-10z" clipRule="evenodd" />
                  </svg>
                  <span className="ml-3">通过 Google 账号登录</span>
                </a>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;