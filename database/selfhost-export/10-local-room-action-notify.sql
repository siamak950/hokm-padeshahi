-- Local replacement for the Supabase Realtime trigger function.
-- Apply on the standalone VPS only, after 09-selfhost-owner-transfer.sql.
-- PostgreSQL delivers NOTIFY only after the surrounding transaction commits.
-- Payload is deliberately small; consumers should fetch the durable action row
-- by sequence/id and must not treat notifications as the source of truth.
-- The Node game engine currently delivers room events over its own WebSocket
-- connections and recovers pending actions from hokm_room_actions; this trigger
-- removes the realtime.send dependency and provides a local notification hook.

CREATE OR REPLACE FUNCTION public.hokm_broadcast_room_action()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key text;
  v_payload jsonb;
BEGIN
  SELECT channel_key
    INTO v_key
    FROM public.hokm_room_channels
   WHERE room_code = NEW.room_code;

  IF v_key IS NOT NULL THEN
    v_payload := jsonb_build_object(
      'sequence', NEW.id,
      'roomCode', NEW.room_code,
      'channelKey', v_key,
      'actionId', NEW.action_id,
      'actionType', NEW.action_type,
      'userId', NEW.user_id,
      'createdAt', NEW.created_at
    );

    PERFORM pg_notify('hokm_room_action', v_payload::text);
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Do not abort a durable room-action insert because an optional wake-up
  -- notification failed. The polling/recovery path remains authoritative.
  RAISE WARNING 'local room action notification failed for room %', NEW.room_code;
  RETURN NEW;
END;
$function$;

-- Existing hokm_room_action_broadcast trigger remains attached to this function.
