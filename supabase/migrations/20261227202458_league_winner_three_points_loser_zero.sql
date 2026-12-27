-- League standings: a completed fixture awards 3 points to the winning team and 0 to the losing team.
-- Preserve the existing result validation, idempotency, locking and settlement logic.
DO $migration$
DECLARE
  definition text;
  needle constant text := 'then 3 else 1 end';
  replacement constant text := 'then 3 else 0 end';
  occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.hokm_league_record_result(text,text,integer,integer,integer,jsonb)'::regprocedure
  ) INTO definition;

  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one league points expression; found %', occurrences;
  END IF;

  definition := replace(definition, needle, replacement);
  EXECUTE definition;
END
$migration$;
