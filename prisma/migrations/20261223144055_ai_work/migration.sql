-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "aiApproved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "aiForId" TEXT,
ADD COLUMN     "aiRunId" TEXT,
ADD COLUMN     "aiSize" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "AiRun" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT,
    "agent" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "outcome" TEXT NOT NULL DEFAULT '',
    "result" TEXT NOT NULL DEFAULT '',
    "startUsed" DOUBLE PRECISION,
    "startResets" TIMESTAMP(3),
    "units" INTEGER,

    CONSTRAINT "AiRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCapacity" (
    "userId" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'pro',
    "keep" INTEGER NOT NULL DEFAULT 20,
    "fiveHourUsed" DOUBLE PRECISION,
    "fiveHourResetsAt" TIMESTAMP(3),
    "weekUsed" DOUBLE PRECISION,
    "weekResetsAt" TIMESTAMP(3),
    "reportedAt" TIMESTAMP(3),

    CONSTRAINT "AiCapacity_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "AiRun_taskId_idx" ON "AiRun"("taskId");

-- CreateIndex
CREATE INDEX "AiRun_outcome_idx" ON "AiRun"("outcome");

-- AddForeignKey
ALTER TABLE "AiRun" ADD CONSTRAINT "AiRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
