-- Expand only: preserve every existing stamp, reward and adjustment.
-- Fail safely if legacy case-variant duplicate accounts need manual resolution.
CREATE UNIQUE INDEX users_normalized_email_key ON users(lower(trim(email)));
ALTER TABLE loyalty_settings ADD COLUMN reward_description TEXT NOT NULL DEFAULT 'Corte gratis';
ALTER TABLE loyalty_rewards ADD COLUMN description TEXT NOT NULL DEFAULT 'Corte gratis',
  ADD COLUMN redeemed_at TIMESTAMP(3), ADD COLUMN redeemed_by_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE loyalty_stamps ADD COLUMN email TEXT;
ALTER TABLE loyalty_rewards ADD COLUMN email TEXT;
ALTER TABLE loyalty_adjustments ADD COLUMN email TEXT;
UPDATE loyalty_stamps x SET email=lower(trim(u.email)) FROM users u WHERE u.id=x.user_id;
UPDATE loyalty_rewards x SET email=lower(trim(u.email)) FROM users u WHERE u.id=x.user_id;
UPDATE loyalty_adjustments x SET email=lower(trim(u.email)) FROM users u WHERE u.id=x.user_id;
ALTER TABLE loyalty_stamps ALTER COLUMN email SET NOT NULL, ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE loyalty_rewards ALTER COLUMN email SET NOT NULL, ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE loyalty_adjustments ALTER COLUMN email SET NOT NULL, ALTER COLUMN user_id DROP NOT NULL;
CREATE INDEX loyalty_stamps_guest_email_idx ON loyalty_stamps(email) WHERE user_id IS NULL;
CREATE INDEX loyalty_rewards_guest_email_idx ON loyalty_rewards(email) WHERE user_id IS NULL;
ALTER TABLE loyalty_settings ADD CONSTRAINT loyalty_reward_description_chk CHECK (length(trim(reward_description)) BETWEEN 3 AND 200);
