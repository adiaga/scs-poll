CREATE TABLE "ScheduledExport" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'weekly',
    "weekday" INTEGER NOT NULL DEFAULT 1,
    "hour" INTEGER NOT NULL DEFAULT 7,
    "tzOffsetMin" INTEGER NOT NULL DEFAULT 0,
    "lastDays" INTEGER NOT NULL DEFAULT 21,
    "columns" JSONB,
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "includePii" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScheduledExport_pkey" PRIMARY KEY ("id")
);
