-- DropIndex
-- Superseded by the (targetType, targetId, createdAt) composite index below.
DROP INDEX "moderation_logs_targetType_targetId_idx";

-- CreateIndex
CREATE INDEX "moderation_logs_action_createdAt_idx" ON "moderation_logs"("action", "createdAt");

-- CreateIndex
CREATE INDEX "moderation_logs_actorId_createdAt_idx" ON "moderation_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "moderation_logs_targetType_targetId_createdAt_idx" ON "moderation_logs"("targetType", "targetId", "createdAt");
