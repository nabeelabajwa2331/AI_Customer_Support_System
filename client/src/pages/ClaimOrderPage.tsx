import { PackageCheck, PackageX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { EmptyState } from '../components/Feedback';
import { Spinner } from '../components/Spinner';
import { ApiError, api } from '../lib/api';

type State = { kind: 'working' } | { kind: 'done'; orderNumber: string } | { kind: 'failed'; message: string };

export function ClaimOrderPage() {
  const { user, restoring } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>({ kind: 'working' });
  const sent = useRef(false);

  useEffect(() => {
    if (!user || !token || sent.current) return;
    sent.current = true;
    api
      .claimOrder(token)
      .then((result) => setState({ kind: 'done', orderNumber: result.orderNumber }))
      .catch((error: unknown) =>
        setState({
          kind: 'failed',
          message: error instanceof ApiError ? error.message : 'The order could not be added. Please try again.',
        }),
      );
  }, [user, token]);

  if (restoring) return <Spinner />;
  // Sign in (or register) first, then come straight back to this link.
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;

  if (!token) {
    return (
      <EmptyState icon={PackageX} title="This link is incomplete">
        Open the full link from your order confirmation.
      </EmptyState>
    );
  }

  if (state.kind === 'working') return <Spinner />;

  if (state.kind === 'failed') {
    return (
      <EmptyState
        icon={PackageX}
        title="We couldn't add this order"
        action={
          <Link to="/assistant" className="button button-secondary">
            Go to the assistant
          </Link>
        }
      >
        {state.message}
      </EmptyState>
    );
  }

  return (
    <EmptyState
      icon={PackageCheck}
      title={`Order ${state.orderNumber} is now on your account`}
      action={
        <Link to="/assistant" className="button button-primary">
          Ask about this order
        </Link>
      }
    >
      The assistant can now answer questions about its status, delivery and refunds.
    </EmptyState>
  );
}
