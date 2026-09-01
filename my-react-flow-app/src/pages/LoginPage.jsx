import { useCallback, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';

import { LoginScreen } from '../components/LoginScreen';
import { notifyUserSessionChanged } from '../hooks/useUserSession';
import {
  clearStoredUserToken,
  getStoredUserSession,
  setStoredUserToken,
} from '../utils/authSession';
import {
  devLoginAs,
  fetchDevUsers,
  loginWithEmailPassword,
} from '../utils/apiClient';


export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [devUsers, setDevUsers] = useState([]);
  const [devUsersLoading, setDevUsersLoading] = useState(import.meta.env.DEV);
  const existing = getStoredUserSession();
  const redirectTo = location.state?.from || '/';

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    let cancelled = false;
    fetchDevUsers().then((users) => {
      if (!cancelled) {
        setDevUsers(users);
        setDevUsersLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, []);

  const handleSubmit = useCallback(async ({ email, password }) => {
    setSubmitting(true);
    setError('');
    try {
      const result = await loginWithEmailPassword(email, password);
      setStoredUserToken(result.token);
      notifyUserSessionChanged();
      navigate(redirectTo, { replace: true });
    } catch (loginError) {
      clearStoredUserToken();
      setError(loginError?.message || 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  }, [navigate, redirectTo]);

  const handleDevLogin = useCallback(async (userId) => {
    setSubmitting(true);
    setError('');
    try {
      const result = await devLoginAs({ userId });
      setStoredUserToken(result.token);
      notifyUserSessionChanged();
      navigate(redirectTo, { replace: true });
    } catch (loginError) {
      clearStoredUserToken();
      setError(loginError?.message || 'Dev login failed.');
    } finally {
      setSubmitting(false);
    }
  }, [navigate, redirectTo]);

  if (existing?.token) return <Navigate to={redirectTo} replace />;

  return (
    <LoginScreen
      submitting={submitting}
      error={error}
      onSubmit={handleSubmit}
      onForgotPassword={() => navigate('/forgot-password')}
      devUsers={devUsers}
      devUsersLoading={devUsersLoading}
      onDevLogin={handleDevLogin}
    />
  );
}
