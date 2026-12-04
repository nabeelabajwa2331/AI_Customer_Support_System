import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Feedback';
import { GoogleSignIn } from '../components/GoogleSignIn';
import { PasswordInput } from '../components/PasswordInput';
import { Spinner } from '../components/Spinner';
import { ApiError, api } from '../lib/api';
import { homePathFor } from '../lib/routes';
import { utmForSignup } from '../lib/utm';
import { AuthShell } from './LoginPage';

export const MINIMUM_AGE = 16;

interface Form {
  name: string;
  email: string;
  password: string;
  acceptTerms: boolean;
  ageConfirmed: boolean;
}

// Mirrors server/src/schemas/auth.schemas.ts so most mistakes are caught before a request.
function validate(form: Form): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  if (form.password.length < 8) errors.password = 'Use at least 8 characters.';
  else if (form.password.length > 72) errors.password = 'Use at most 72 characters.';
  if (!form.acceptTerms) errors.acceptTerms = 'You need to accept the Terms and Privacy Policy to continue.';
  if (!form.ageConfirmed) errors.ageConfirmed = `You must be at least ${MINIMUM_AGE} to create an account.`;
  return errors;
}

export function RegisterPage() {
  const { user, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  // Where to continue after signing in, e.g. an order claim link.
  const from = (useLocation().state as { from?: string } | null)?.from;
  // Boxes start unticked: consent must be an active choice.
  const [form, setForm] = useState<Form>({
    name: '',
    email: '',
    password: '',
    acceptTerms: false,
    ageConfirmed: false,
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to={homePathFor(user.role)} replace />;

  const update = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const consented = form.acceptTerms && form.ageConfirmed;

  async function handleGoogle(credential: string) {
    setError(null);
    setSubmitting(true);
    try {
      const signedIn = await signInWithGoogle(credential);
      navigate(from ?? homePathFor(signedIn.role), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Google sign-up failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const errors = validate(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const utm = utmForSignup();
      await api.register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        acceptTerms: true,
        ageConfirmed: true,
        ...(utm ? { utm } : {}),
      });
      navigate('/login', { replace: true, state: { registered: true, from } });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'An account with this email already exists.'
          : err instanceof ApiError
            ? err.message
            : 'Registration failed. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <h1>Create an account</h1>
        <p className="muted">Free. Get answers about orders, refunds and policies.</p>

        {error ? <Alert tone="error">{error}</Alert> : null}

        <label className="field">
          <span>Full name</span>
          <input
            autoComplete="name"
            value={form.name}
            onChange={(e) => update('name', e.target.value)}
            aria-invalid={!!fieldErrors.name}
          />
          {fieldErrors.name ? <small className="field-error">{fieldErrors.name}</small> : null}
        </label>

        <label className="field">
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(e) => update('email', e.target.value)}
            aria-invalid={!!fieldErrors.email}
          />
          {fieldErrors.email ? <small className="field-error">{fieldErrors.email}</small> : null}
        </label>

        <label className="field">
          <span>Password</span>
          <PasswordInput
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => update('password', e.target.value)}
            aria-invalid={!!fieldErrors.password}
          />
          {fieldErrors.password ? (
            <small className="field-error">{fieldErrors.password}</small>
          ) : (
            <small className="field-hint">At least 8 characters.</small>
          )}
        </label>

        <div className="consent-group">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.acceptTerms}
              onChange={(e) => update('acceptTerms', e.target.checked)}
              aria-invalid={!!fieldErrors.acceptTerms}
            />
            <span>
              I agree to the{' '}
              <Link to="/terms" target="_blank">
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link to="/privacy" target="_blank">
                Privacy Policy
              </Link>
              .
            </span>
          </label>
          {fieldErrors.acceptTerms ? <small className="field-error">{fieldErrors.acceptTerms}</small> : null}

          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.ageConfirmed}
              onChange={(e) => update('ageConfirmed', e.target.checked)}
              aria-invalid={!!fieldErrors.ageConfirmed}
            />
            <span>I am at least {MINIMUM_AGE} years old.</span>
          </label>
          {fieldErrors.ageConfirmed ? <small className="field-error">{fieldErrors.ageConfirmed}</small> : null}
        </div>

        <button type="submit" className="button button-primary button-block" disabled={submitting}>
          {submitting ? <Spinner size="sm" /> : null}
          {submitting ? 'Creating account' : 'Create account'}
        </button>

        {consented ? (
          <GoogleSignIn text="signup_with" onCredential={(c) => void handleGoogle(c)} onError={setError} />
        ) : (
          <p className="field-hint center">Tick both boxes above to sign up with Google.</p>
        )}

        <p className="auth-switch">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
