-- AlterTable
ALTER TABLE "users" ADD COLUMN "signup_source" JSONB,
ADD COLUMN "terms_accepted_at" TIMESTAMP(3);
