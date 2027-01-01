-- READ-ONLY SOURCE EXPORT from the current Hokm Padeshahi PostgreSQL database.
-- Generated for self-host migration analysis only; NOT approved for direct execution.
-- Trigger functions are included in 02-public-functions-a.sql; adapt realtime broadcast before applying.

CREATE TRIGGER hokm_league_roster_guard BEFORE INSERT OR UPDATE OF captain_id, partner_id, season_id ON hokm_league_teams FOR EACH ROW EXECUTE FUNCTION hokm_league_guard_roster();
CREATE TRIGGER hokm_room_action_broadcast AFTER INSERT ON hokm_room_actions FOR EACH ROW EXECUTE FUNCTION hokm_broadcast_room_action();
