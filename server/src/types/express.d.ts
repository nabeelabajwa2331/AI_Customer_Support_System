import type { Role } from '@prisma/client';

// Authenticated user attached by the `authenticate` middleware.
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; role: Role };
      /** Set only for the WhatsApp webhook, to verify Meta's signature. */
      rawBody?: Buffer;
    }
  }
}

export {};
