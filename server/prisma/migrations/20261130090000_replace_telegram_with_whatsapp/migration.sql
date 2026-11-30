-- AlterEnum
ALTER TYPE "ConversationChannel" RENAME VALUE 'TELEGRAM' TO 'WHATSAPP';

-- DropTable
DROP TABLE "telegram_link_codes";

-- DropIndex
DROP INDEX "users_telegram_chat_id_key";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "telegram_chat_id",
ADD COLUMN "whatsapp_number" VARCHAR(20);

-- CreateTable
CREATE TABLE "whatsapp_link_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_link_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_whatsapp_number_key" ON "users"("whatsapp_number");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_link_codes_code_hash_key" ON "whatsapp_link_codes"("code_hash");

-- CreateIndex
CREATE INDEX "whatsapp_link_codes_user_id_idx" ON "whatsapp_link_codes"("user_id");

-- AddForeignKey
ALTER TABLE "whatsapp_link_codes" ADD CONSTRAINT "whatsapp_link_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
