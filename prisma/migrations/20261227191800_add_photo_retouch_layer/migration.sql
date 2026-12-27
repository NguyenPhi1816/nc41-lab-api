-- AlterTable
ALTER TABLE "photo_edits"
ADD COLUMN "retouchDriveFileId" TEXT,
ADD COLUMN "retouchMimeType" TEXT,
ADD COLUMN "retouchSizeBytes" BIGINT NOT NULL DEFAULT 0;
