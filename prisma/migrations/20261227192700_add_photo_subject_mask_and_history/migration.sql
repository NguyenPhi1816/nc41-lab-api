-- AlterTable
ALTER TABLE "photo_edits"
ADD COLUMN "subjectMaskDriveFileId" TEXT,
ADD COLUMN "subjectMaskMimeType" TEXT,
ADD COLUMN "subjectMaskSizeBytes" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN "editHistory" JSONB;
