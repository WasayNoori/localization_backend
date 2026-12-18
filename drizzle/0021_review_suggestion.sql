ALTER TABLE "course_translations" ADD COLUMN "review_suggestion" jsonb;--> statement-breakpoint
ALTER TABLE "lesson_translations" ADD COLUMN "review_suggestion" jsonb;--> statement-breakpoint
ALTER TABLE "section_translations" ADD COLUMN "review_suggestion" jsonb;