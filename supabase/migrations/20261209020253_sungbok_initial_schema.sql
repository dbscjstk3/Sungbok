-- Sungbok Supabase schema. Apply once to a new, empty Supabase project.
BEGIN;
SET LOCAL search_path = public, extensions;

CREATE TABLE players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  real_name TEXT NOT NULL,
  summoner_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE players ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone can read players" ON players
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY "anyone can add player" ON players
  FOR INSERT TO anon, authenticated
  WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON players TO anon, authenticated;


CREATE POLICY "anyone can update player" ON players
  FOR UPDATE TO anon, authenticated
  USING (true)
  WITH CHECK (true);

CREATE POLICY "anyone can delete player" ON players
  FOR DELETE TO anon, authenticated
  USING (true);

GRANT UPDATE, DELETE ON players TO anon, authenticated;


CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can read sessions" ON sessions FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anyone can insert sessions" ON sessions FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "anyone can update sessions" ON sessions FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON sessions TO anon, authenticated;

CREATE TABLE rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  team1_ids TEXT[] NOT NULL,
  team2_ids TEXT[] NOT NULL,
  winner_team SMALLINT CHECK (winner_team IN (1, 2)),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can read rounds" ON rounds FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anyone can insert rounds" ON rounds FOR INSERT TO anon, authenticated WITH CHECK (true);

GRANT SELECT, INSERT ON rounds TO anon, authenticated;


ALTER TABLE sessions ADD COLUMN bet_amount INTEGER NOT NULL DEFAULT 0;


ALTER TABLE public.rounds ADD COLUMN team1_champions text[], ADD COLUMN team2_champions text[];

CREATE OR REPLACE FUNCTION public.merge_match_sessions(
  p_target_session_id UUID,
  p_source_session_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_source_ids UUID[];
  v_expected_count INTEGER;
  v_found_count INTEGER;
  v_moved_rounds INTEGER;
BEGIN
  IF p_target_session_id IS NULL THEN
    RAISE EXCEPTION 'target session is required';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT source_id), ARRAY[]::UUID[])
  INTO v_source_ids
  FROM unnest(COALESCE(p_source_session_ids, ARRAY[]::UUID[])) AS source_id
  WHERE source_id IS NOT NULL
    AND source_id <> p_target_session_id;

  v_expected_count := cardinality(v_source_ids);
  IF v_expected_count = 0 THEN
    RAISE EXCEPTION 'at least one source session is required';
  END IF;

  PERFORM 1
  FROM public.sessions
  WHERE id = p_target_session_id
    AND ended_at IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target session does not exist or is not completed';
  END IF;

  PERFORM id
  FROM public.sessions
  WHERE id = ANY(v_source_ids)
    AND ended_at IS NOT NULL
  FOR UPDATE;

  SELECT count(*)
  INTO v_found_count
  FROM public.sessions
  WHERE id = ANY(v_source_ids)
    AND ended_at IS NOT NULL;

  IF v_found_count <> v_expected_count THEN
    RAISE EXCEPTION 'one or more source sessions do not exist or are not completed';
  END IF;

  UPDATE public.rounds
  SET session_id = p_target_session_id
  WHERE session_id = ANY(v_source_ids);
  GET DIAGNOSTICS v_moved_rounds = ROW_COUNT;

  DELETE FROM public.sessions
  WHERE id = ANY(v_source_ids);

  RETURN v_moved_rounds;
END;
$$;

REVOKE ALL ON FUNCTION public.merge_match_sessions(UUID, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.merge_match_sessions(UUID, UUID[]) TO anon, authenticated;


CREATE TABLE IF NOT EXISTS public.app_event_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  event_type text NOT NULL,
  status text NOT NULL,
  session_id uuid,
  round_id uuid,
  round_number integer,
  trigger_source text,
  scheduled_for timestamptz,
  page_visibility text,
  candidate_count integer,
  matched_count integer,
  duration_ms integer,
  http_status integer,
  error_code text,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT app_event_logs_round_number_check
    CHECK (round_number IS NULL OR round_number > 0),
  CONSTRAINT app_event_logs_counts_check
    CHECK (
      (candidate_count IS NULL OR candidate_count >= 0)
      AND (matched_count IS NULL OR matched_count >= 0)
      AND (duration_ms IS NULL OR duration_ms >= 0)
    )
);

CREATE INDEX IF NOT EXISTS app_event_logs_created_at_idx
  ON public.app_event_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS app_event_logs_session_created_at_idx
  ON public.app_event_logs (session_id, created_at DESC)
  WHERE session_id IS NOT NULL;

ALTER TABLE public.app_event_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_event_logs FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.log_app_event(
  p_event_type text,
  p_status text,
  p_session_id uuid DEFAULT NULL,
  p_round_id uuid DEFAULT NULL,
  p_round_number integer DEFAULT NULL,
  p_trigger_source text DEFAULT NULL,
  p_scheduled_for timestamptz DEFAULT NULL,
  p_page_visibility text DEFAULT NULL,
  p_candidate_count integer DEFAULT NULL,
  p_matched_count integer DEFAULT NULL,
  p_duration_ms integer DEFAULT NULL,
  p_http_status integer DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_event_type NOT IN (
    'champion_fetch',
    'round_save',
    'round_undo',
    'session_restore'
  ) THEN
    RAISE EXCEPTION 'unsupported event type';
  END IF;

  IF p_status IS NULL OR length(p_status) > 40 THEN
    RAISE EXCEPTION 'invalid event status';
  END IF;

  IF p_page_visibility IS NOT NULL
    AND p_page_visibility NOT IN ('visible', 'hidden', 'prerender', 'unloaded', 'unknown') THEN
    RAISE EXCEPTION 'invalid page visibility';
  END IF;

  IF pg_column_size(COALESCE(p_metadata, '{}'::jsonb)) > 4096 THEN
    RAISE EXCEPTION 'event metadata is too large';
  END IF;

  -- Keep diagnostic data for 30 days. Cleanup runs opportunistically whenever
  -- a new event arrives, so no separate scheduler or edge function is required.
  DELETE FROM public.app_event_logs
  WHERE created_at < now() - interval '30 days';

  INSERT INTO public.app_event_logs (
    event_type,
    status,
    session_id,
    round_id,
    round_number,
    trigger_source,
    scheduled_for,
    page_visibility,
    candidate_count,
    matched_count,
    duration_ms,
    http_status,
    error_code,
    error_message,
    metadata
  )
  VALUES (
    p_event_type,
    left(p_status, 40),
    p_session_id,
    p_round_id,
    p_round_number,
    left(p_trigger_source, 60),
    p_scheduled_for,
    p_page_visibility,
    p_candidate_count,
    p_matched_count,
    p_duration_ms,
    p_http_status,
    left(p_error_code, 80),
    left(p_error_message, 300),
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.log_app_event(
  text, text, uuid, uuid, integer, text, timestamptz, text,
  integer, integer, integer, integer, text, text, jsonb
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.log_app_event(
  text, text, uuid, uuid, integer, text, timestamptz, text,
  integer, integer, integer, integer, text, text, jsonb
) TO anon, authenticated;


DROP POLICY IF EXISTS "anyone can delete rounds" ON public.rounds;

CREATE POLICY "anyone can delete rounds"
  ON public.rounds
  FOR DELETE
  TO anon, authenticated
  USING (true);

GRANT DELETE ON public.rounds TO anon, authenticated;


CREATE OR REPLACE VIEW public.rounds_readable
WITH (security_invoker = true)
AS
SELECT
  r.id,
  r.session_id,
  r.created_at,
  r.winner_team,
  COALESCE(team1.names, ARRAY[]::text[]) AS team1_names,
  COALESCE(team2.names, ARRAY[]::text[]) AS team2_names,
  r.team1_champions,
  r.team2_champions,
  r.team1_ids,
  r.team2_ids
FROM public.rounds AS r
LEFT JOIN LATERAL (
  SELECT array_agg(
    COALESCE(p.real_name, '[unknown player]')
    ORDER BY member.position
  ) AS names
  FROM unnest(r.team1_ids) WITH ORDINALITY AS member(player_id, position)
  LEFT JOIN public.players AS p ON p.id::text = member.player_id
) AS team1 ON true
LEFT JOIN LATERAL (
  SELECT array_agg(
    COALESCE(p.real_name, '[unknown player]')
    ORDER BY member.position
  ) AS names
  FROM unnest(r.team2_ids) WITH ORDINALITY AS member(player_id, position)
  LEFT JOIN public.players AS p ON p.id::text = member.player_id
) AS team2 ON true;

COMMENT ON VIEW public.rounds_readable IS
  'Human-readable round data with player names resolved in team order.';

GRANT SELECT ON public.rounds_readable TO anon, authenticated;


ALTER TABLE public.rounds
  ADD COLUMN team1_names text[],
  ADD COLUMN team2_names text[];

CREATE OR REPLACE FUNCTION public.sync_round_player_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  SELECT COALESCE(
    array_agg(COALESCE(p.real_name, '[unknown player]') ORDER BY member.position),
    ARRAY[]::text[]
  )
  INTO NEW.team1_names
  FROM unnest(NEW.team1_ids) WITH ORDINALITY AS member(player_id, position)
  LEFT JOIN public.players AS p ON p.id::text = member.player_id;

  SELECT COALESCE(
    array_agg(COALESCE(p.real_name, '[unknown player]') ORDER BY member.position),
    ARRAY[]::text[]
  )
  INTO NEW.team2_names
  FROM unnest(NEW.team2_ids) WITH ORDINALITY AS member(player_id, position)
  LEFT JOIN public.players AS p ON p.id::text = member.player_id;

  RETURN NEW;
END;
$$;

CREATE TRIGGER sync_round_player_names_before_write
BEFORE INSERT OR UPDATE OF team1_ids, team2_ids
ON public.rounds
FOR EACH ROW
EXECUTE FUNCTION public.sync_round_player_names();

REVOKE ALL ON FUNCTION public.sync_round_player_names() FROM PUBLIC;

UPDATE public.rounds
SET
  team1_ids = team1_ids,
  team2_ids = team2_ids;

ALTER TABLE public.rounds
  ALTER COLUMN team1_names SET DEFAULT ARRAY[]::text[],
  ALTER COLUMN team1_names SET NOT NULL,
  ALTER COLUMN team2_names SET DEFAULT ARRAY[]::text[],
  ALTER COLUMN team2_names SET NOT NULL;

COMMENT ON COLUMN public.rounds.team1_names IS
  'Player names resolved from team1_ids in the same array order.';

COMMENT ON COLUMN public.rounds.team2_names IS
  'Player names resolved from team2_ids in the same array order.';

CREATE OR REPLACE FUNCTION public.refresh_round_player_names_after_rename()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.rounds
  SET
    team1_ids = team1_ids,
    team2_ids = team2_ids
  WHERE OLD.id::text = ANY(team1_ids)
     OR OLD.id::text = ANY(team2_ids);

  RETURN NEW;
END;
$$;

CREATE TRIGGER refresh_round_player_names_after_rename
AFTER UPDATE OF real_name
ON public.players
FOR EACH ROW
WHEN (OLD.real_name IS DISTINCT FROM NEW.real_name)
EXECUTE FUNCTION public.refresh_round_player_names_after_rename();

REVOKE ALL ON FUNCTION public.refresh_round_player_names_after_rename() FROM PUBLIC;


CREATE TABLE public.highlights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_name text NOT NULL,
  title text NOT NULL,
  video_url text NOT NULL,
  video_key text NOT NULL UNIQUE,
  file_size integer NOT NULL,
  duration_seconds numeric(5, 2) NOT NULL,
  content_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT highlights_uploader_name_check CHECK (
    length(btrim(uploader_name)) BETWEEN 1 AND 30
  ),
  CONSTRAINT highlights_title_check CHECK (
    length(btrim(title)) BETWEEN 1 AND 80
  ),
  CONSTRAINT highlights_file_size_check CHECK (
    file_size BETWEEN 1 AND 26214400
  ),
  CONSTRAINT highlights_duration_check CHECK (
    duration_seconds > 0 AND duration_seconds <= 30
  ),
  CONSTRAINT highlights_content_type_check CHECK (
    content_type IN ('video/mp4', 'video/webm')
  )
);

CREATE INDEX highlights_created_at_idx
  ON public.highlights (created_at DESC);

ALTER TABLE public.highlights ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone can read highlights"
  ON public.highlights
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "anyone can add highlights"
  ON public.highlights
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON public.highlights TO anon, authenticated;



DROP POLICY "anyone can add highlights" ON public.highlights;
REVOKE INSERT ON public.highlights FROM anon, authenticated;

ALTER TABLE public.highlights
  DROP CONSTRAINT highlights_file_size_check,
  DROP CONSTRAINT highlights_duration_check;

ALTER TABLE public.highlights
  ADD CONSTRAINT highlights_file_size_check CHECK (
    file_size BETWEEN 1 AND 52428800
  ),
  ADD CONSTRAINT highlights_duration_check CHECK (
    duration_seconds > 0 AND duration_seconds <= 60
  );

CREATE TABLE public.highlight_passwords (
  highlight_id uuid PRIMARY KEY
    REFERENCES public.highlights(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.highlight_passwords ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.highlight_passwords FROM PUBLIC, anon, authenticated;


-- Password hashes and highlight writes are server-only.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON public.players, public.sessions, public.rounds, public.app_event_logs, public.highlights, public.highlight_passwords TO service_role;

-- Public playback, uploads/deletes only via server-issued signed URLs and secret key.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('highlights', 'highlights', true, 52428800, ARRAY['video/mp4', 'video/webm']);

NOTIFY pgrst, 'reload schema';
COMMIT;