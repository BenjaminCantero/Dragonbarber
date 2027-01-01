-- Manual, guarded physical rollback. Revert application code as well.
-- Never discard guest ownership, reward descriptions or redemption audit data.
BEGIN;
DO $$ BEGIN
  IF current_setting('port') <> '55439'
    OR current_setting('data_directory') NOT LIKE '%/.local-dev/postgres'
    OR NOT (current_database() = 'dragonbarber_dev' OR current_database() LIKE 'dragonbarber_migration_%')
  THEN RAISE EXCEPTION 'Rollback allowed only on the isolated local development cluster';
  END IF;
  IF EXISTS (SELECT 1 FROM loyalty_stamps WHERE user_id IS NULL)
    OR EXISTS (SELECT 1 FROM loyalty_rewards WHERE user_id IS NULL OR description <> 'Corte gratis' OR redeemed_at IS NOT NULL OR redeemed_by_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM loyalty_adjustments WHERE user_id IS NULL)
    OR EXISTS (SELECT 1 FROM loyalty_settings WHERE reward_description <> 'Corte gratis')
    OR EXISTS (SELECT 1 FROM loyalty_stamps x JOIN users u ON u.id=x.user_id WHERE x.email <> lower(trim(u.email)))
    OR EXISTS (SELECT 1 FROM loyalty_rewards x JOIN users u ON u.id=x.user_id WHERE x.email <> lower(trim(u.email)))
    OR EXISTS (SELECT 1 FROM loyalty_adjustments x JOIN users u ON u.id=x.user_id WHERE x.email <> lower(trim(u.email)))
  THEN RAISE EXCEPTION 'Rollback refused: preserve/export new loyalty data before changing schema';
  END IF;
END $$;
ALTER TABLE loyalty_stamps ALTER COLUMN user_id SET NOT NULL, DROP COLUMN email;
ALTER TABLE loyalty_rewards ALTER COLUMN user_id SET NOT NULL, DROP COLUMN email,
  DROP COLUMN description, DROP COLUMN redeemed_at, DROP COLUMN redeemed_by_id;
ALTER TABLE loyalty_adjustments ALTER COLUMN user_id SET NOT NULL, DROP COLUMN email;
ALTER TABLE loyalty_settings DROP CONSTRAINT loyalty_reward_description_chk, DROP COLUMN reward_description;
DROP INDEX users_normalized_email_key;
COMMIT;
