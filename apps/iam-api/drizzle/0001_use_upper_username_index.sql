DROP INDEX "iam"."users_username_lower_uidx";--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_upper_uidx" ON "iam"."users" USING btree (upper("username"));