\\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE
  v_user text := '__hokm_wallet_acceptance__';
  v_event text := 'wallet-acceptance-event-20261230';
  v_balance bigint;
  v_first jsonb;
  v_duplicate jsonb;
  v_ledger_count integer;
BEGIN
  DELETE FROM public.hokm_users WHERE id=v_user;
  INSERT INTO public.hokm_users(id,username,display_name,password_hash,role,level)
  VALUES(v_user,'wallet_acceptance_probe','Wallet Acceptance Probe','not-a-login-hash','user',1);
  INSERT INTO public.hokm_wallets(user_id,balance) VALUES(v_user,100);

  v_balance := public.hokm_apply_coin_delta(v_user,25,'acceptance_credit','acceptance credit',NULL);
  IF v_balance<>125 THEN RAISE EXCEPTION 'credit_test_failed: %',v_balance; END IF;
  v_balance := public.hokm_apply_coin_delta(v_user,-40,'acceptance_debit','acceptance debit',NULL);
  IF v_balance<>85 THEN RAISE EXCEPTION 'debit_test_failed: %',v_balance; END IF;

  BEGIN
    PERFORM public.hokm_apply_coin_delta(v_user,-1000,'acceptance_overdraft','must reject',NULL);
    RAISE EXCEPTION 'negative_balance_guard_failed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='negative_balance_guard_failed' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE '%wallet_not_found_or_insufficient%' THEN RAISE; END IF;
  END;
  SELECT balance INTO v_balance FROM public.hokm_wallets WHERE user_id=v_user;
  IF v_balance<>85 THEN RAISE EXCEPTION 'balance_changed_after_rejected_debit: %',v_balance; END IF;

  v_first := public.hokm_apply_game_event(v_event,v_user,-10,'acceptance_game_fee','one-time game fee',0);
  IF (v_first->>'duplicate')::boolean IS DISTINCT FROM false OR (v_first->>'balance')::bigint<>75 THEN
    RAISE EXCEPTION 'first_game_event_failed: %',v_first;
  END IF;
  v_duplicate := public.hokm_apply_game_event(v_event,v_user,-10,'acceptance_game_fee','one-time game fee',0);
  IF (v_duplicate->>'duplicate')::boolean IS DISTINCT FROM true OR (v_duplicate->>'balance')::bigint<>75 THEN
    RAISE EXCEPTION 'duplicate_event_not_idempotent: %',v_duplicate;
  END IF;
  BEGIN
    PERFORM public.hokm_apply_game_event(v_event,v_user,-11,'acceptance_game_fee','one-time game fee',0);
    RAISE EXCEPTION 'event_payload_mismatch_guard_failed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='event_payload_mismatch_guard_failed' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE '%game_event_payload_mismatch%' THEN RAISE; END IF;
  END;
  SELECT balance INTO v_balance FROM public.hokm_wallets WHERE user_id=v_user;
  SELECT count(*) INTO v_ledger_count FROM public.hokm_coin_ledger
    WHERE user_id=v_user AND kind='acceptance_game_fee';
  IF v_balance<>75 OR v_ledger_count<>1 THEN
    RAISE EXCEPTION 'ledger_or_final_balance_failed: balance %, rows %',v_balance,v_ledger_count;
  END IF;
  RAISE NOTICE 'WALLET_ACCEPTANCE_OK credit=125 debit=85 overdraft=rejected event_balance=75 duplicate=ignored ledger_rows=1 mismatch=rejected';
END
$test$;
ROLLBACK;
