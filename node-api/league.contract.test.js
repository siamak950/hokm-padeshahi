import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationDir = new URL("../supabase/migrations/", import.meta.url);
const read = name => readFile(new URL(name, migrationDir), "utf8");

function schedule(teamCount, format) {
  const ids = Array.from({ length: teamCount }, (_, i) => i + 1);
  const legs = format === "single_round_robin" ? 1 : 2;
  const slots = teamCount % 2 ? teamCount + 1 : teamCount;
  if (slots > teamCount) ids.push(null);
  const roundsPerLeg = slots - 1;
  const fixtures = [];
  let rotation = [...ids];
  for (let leg = 0; leg < legs; leg++) {
    for (let round = 1; round <= roundsPerLeg; round++) {
      const pairs = [];
      for (let i = 0; i < slots / 2; i++) {
        const a = rotation[i], b = rotation[slots - 1 - i];
        if (a !== null && b !== null) pairs.push([a, b]);
      }
      fixtures.push({ round: leg * roundsPerLeg + round, pairs });
      const last = rotation.pop();
      rotation.splice(1, 0, last);
    }
    rotation = [...ids];
  }
  return fixtures;
}

test("league round-robin schedules cover every pair once per leg for 2..20 teams", () => {
  for (let count = 2; count <= 20; count++) {
    for (const format of ["single_round_robin", "double_round_robin"]) {
      const rounds = schedule(count, format);
      const legs = format === "single_round_robin" ? 1 : 2;
      assert.equal(rounds.length, (count % 2 ? count : count - 1) * legs);
      const pairs = rounds.flatMap(r => r.pairs);
      assert.equal(pairs.length, count * (count - 1) / 2 * legs);
      for (const round of rounds) {
        const players = round.pairs.flat();
        assert.equal(new Set(players).size, players.length, "a team cannot play twice in one round");
      }
      const counts = new Map();
      for (const [a, b] of pairs) {
        const key = [Math.min(a, b), Math.max(a, b)].join("-");
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      assert.equal(counts.size, count * (count - 1) / 2);
      assert.ok([...counts.values()].every(value => value === legs));
    }
  }
});

test("20-team league creates 190 single-leg or 380 home-away fixtures", () => {
  assert.equal(schedule(20, "single_round_robin").flatMap(r => r.pairs).length, 190);
  assert.equal(schedule(20, "double_round_robin").flatMap(r => r.pairs).length, 380);
});

test("league migration enforces odd best-of hands and configurable season rules", async () => {
  const sql = await read("20261228130000_prevent_premature_league_champion_payout.sql");
  assert.match(sql, /hands_per_match%2=1/);
  assert.match(sql, /hands_required%2=1/);
  const config = await read("20261227180000_league_rules_auto_schedule_prize_and_chat.sql");
  for (const token of ["single_round_robin", "double_round_robin", "match_interval_minutes", "duration_hours", "auto_start", "hokm_league_start_due"]) {
    assert.ok(config.includes(token), "missing league config/scheduler contract: " + token);
  }
});

test("team entry fee is charged once per team and added once to prize pool", async () => {
  const sql = await read("20261227193000_charge_league_fee_per_team.sql");
  assert.match(sql, /entry_fee_per_team/);
  assert.match(sql, /hokm_apply_coin_delta\(p_captain,-fee,'league_entry'/);
  assert.match(sql, /prize_pool=prize_pool\+fee/);
  assert.doesNotMatch(sql, /hokm_apply_coin_delta\(p_partner/);
});

test("league win/loss scoring is 3/1 for normal results and admin forfeits", async () => {
  const sql = await read("20261230120000_restore_league_loser_one_point.sql");
  assert.match(sql, /then 3 else 1 end/);
  assert.match(sql, /winner_id then 3 else 1 end/);
});

test("match result path retains idempotency, four-player validation and safe champion payout gate", async () => {
  const resultSql = await read("20261227210756_serialize_hokm_league_match_result_retries.sql");
  assert.match(resultSql, /pg_advisory_xact_lock/);
  assert.match(resultSql, /MATCH_ID_PAYLOAD_CONFLICT/);
  assert.match(resultSql, /LEAGUE_PLAYER_MISMATCH/);
  assert.match(resultSql, /jsonb_array_length\(p_players\)<>4/);
  const payoutSql = await read("20261228130000_prevent_premature_league_champion_payout.sql");
  assert.match(payoutSql, /status<>'finished'/);
  assert.match(payoutSql, /hokm_league_payout_champion/);
});

test("postponed fixtures require an audited admin resolution and valid forfeiting team", async () => {
  const sql = await read("20261228160000_require_valid_forfeit_team.sql");
  for (const token of ["LEAGUE_ADMIN_REQUIRED", "FIXTURE_NOT_POSTPONED", "INVALID_RESCHEDULE_TIME", "INVALID_FORFEIT_TEAM", "hokm_league_fixture_admin_actions"]) {
    assert.ok(sql.includes(token), "missing postponed fixture safeguard: " + token);
  }
});

test("league champion tie-break and split payout remain deterministic and idempotent", async () => {
  const sql = await read("20261227180000_league_rules_auto_schedule_prize_and_chat.sql");
  assert.match(sql, /order by points desc,wins desc,\(goals_for-goals_against\) desc,goals_for desc,created_at asc limit 1/);
  assert.match(sql, /captain_amount:=\(s\.prize_pool\+1\)\/2;partner_amount:=s\.prize_pool\/2/);
  assert.match(sql, /on conflict do nothing/);
  assert.match(sql, /payout_completed_at is not null then return jsonb_build_object\('paid',true,'duplicate',true/);
  assert.match(sql, /hokm_apply_coin_delta\(t\.captain_id,captain_amount,'league_prize'/);
  assert.match(sql, /hokm_apply_coin_delta\(t\.partner_id,partner_amount,'league_prize'/);
});

test("league deadline postpones unfinished fixtures instead of paying a premature champion", async () => {
  const sql = await read("20261228130000_prevent_premature_league_champion_payout.sql");
  assert.match(sql, /status='postponed' where season_id=s\.id and status='scheduled'/);
  assert.match(sql, /status<>'finished'/);
  assert.match(sql, /perform public\.hokm_league_payout_champion\(s\.id\)/);
  assert.match(sql, /status='completed'/);
});

test("free PostgreSQL league integration workflow is isolated from production", async () => {
  const workflow = await readFile(new URL("../.github/workflows/qa-league-postgres.yml", import.meta.url), "utf8");
  assert.match(workflow, /image: postgres:17/);
  assert.match(workflow, /PGDATABASE: hokm_qa/);
  assert.match(workflow, /qa\/room-message-concurrency-20261230/);\n  assert.match(workflow, /selfhost\/vps-postgres-migration-20261230/);
  assert.match(workflow, /20261230120000_restore_league_loser_one_point\.sql/);
  assert.doesNotMatch(workflow, /SUPABASE_URL|SUPABASE_SECRET_KEY|194\.213\.118\.27|hokm-deploy/);
});
