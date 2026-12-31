ALTER TABLE "iam"."branches" ALTER COLUMN "created_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "iam"."branches" ALTER COLUMN "updated_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "iam"."user_branches" ALTER COLUMN "is_active" SET DEFAULT true;