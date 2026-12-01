import { z } from 'zod';

// Trims, validates a basic shape, and lower-cases so uniqueness is case-insensitive.
const emailSchema = z
  .string()
  .trim()
  .min(3, 'A valid email address is required')
  .max(255, 'Email must be at most 255 characters')
  .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
    message: 'A valid email address is required',
  })
  .transform((value) => value.toLowerCase());

// bcrypt only uses the first 72 bytes; cap length to avoid silently ignored input.
const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters');

/** Minimum age to create an account; younger users need a parent or guardian. */
export const MINIMUM_AGE = 16;

const utmValue = z.string().trim().min(1).max(100).optional();

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
  email: emailSchema,
  password: passwordSchema,
  acceptTerms: z.literal(true, 'You must accept the Terms of Service and Privacy Policy'),
  ageConfirmed: z.literal(true, `You must be at least ${MINIMUM_AGE} years old`),
  // Sent only when the visitor allowed optional cookies.
  utm: z
    .object({
      source: utmValue,
      medium: utmValue,
      campaign: utmValue,
      term: utmValue,
      content: utmValue,
    })
    .strict()
    .optional(),
});

export const deleteAccountSchema = z.object({
  confirmEmail: z.string().trim().min(1, 'Type your email address to confirm').max(255),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(72),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'refreshToken is required'),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(72),
  newPassword: passwordSchema,
});

export const googleLoginSchema = z.object({
  credential: z.string().min(1, 'credential is required').max(4096, 'credential is too long'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
