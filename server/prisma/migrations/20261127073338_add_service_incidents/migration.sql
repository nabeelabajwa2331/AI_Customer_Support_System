-- CreateEnum
CREATE TYPE "IncidentImpact" AS ENUM ('DEGRADED', 'PARTIAL_OUTAGE', 'MAJOR_OUTAGE');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED');

-- CreateTable
CREATE TABLE "service_incidents" (
    "id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "message" TEXT NOT NULL,
    "component" VARCHAR(80),
    "impact" "IncidentImpact" NOT NULL DEFAULT 'DEGRADED',
    "status" "IncidentStatus" NOT NULL DEFAULT 'INVESTIGATING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_incidents_status_started_at_idx" ON "service_incidents"("status", "started_at");

-- AddForeignKey
ALTER TABLE "service_incidents" ADD CONSTRAINT "service_incidents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
