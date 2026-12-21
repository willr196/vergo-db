-- Admin > Inbox > To do. See src/routes/adminTodos.ts.
CREATE TABLE IF NOT EXISTS "AdminTodo" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "section" VARCHAR(120) NOT NULL DEFAULT 'General',
    "done" BOOLEAN NOT NULL DEFAULT false,
    "doneAt" TIMESTAMP(3),
    "doneBy" VARCHAR(100),
    "createdBy" VARCHAR(100),
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminTodo_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AdminTodo_done_position_idx" ON "AdminTodo"("done", "position");
