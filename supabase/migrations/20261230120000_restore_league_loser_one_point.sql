-- Restore the requested league scoring: win = 3 points, loss = 1 point.
-- Keep all existing validation, locking, idempotency and payout logic intact.
DO $migration$
DECLARE
  definition text;
  needle constant text := 'points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 0 end';
  replacement constant text := 'points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 1 end';
  occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.hokm_league_record_result(text,text,integer,integer,integer,jsonb)'::regprocedure
  ) INTO definition;
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Expected one league match scoring expression; found %', occurrences;
  END IF;
  EXECUTE replace(definition, needle, replacement);
END
$migration$;

DO $migration$
DECLARE
  definition text;
  needle constant text := 'points=points+case when id=winner_id then 3 else 0 end';
  replacement constant text := 'points=points+case when id=winner_id then 3 else 1 end';
  occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.hokm_league_admin_resolve_fixture(uuid,text,timestamp with time zone,uuid,text,text)'::regprocedure
  ) INTO definition;
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Expected one admin forfeit scoring expression; found %', occurrences;
  END IF;
  EXECUTE replace(definition, needle, replacement);
END
$migration$;
