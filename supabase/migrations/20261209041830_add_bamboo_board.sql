-- Anonymous posts use PIN-checked RPC writes; password hashes remain private.
BEGIN;

CREATE TABLE public.bamboo_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nickname text NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bamboo_posts_feed_idx ON public.bamboo_posts (created_at DESC, id DESC);

CREATE TABLE public.bamboo_post_secrets (
  post_id uuid PRIMARY KEY REFERENCES public.bamboo_posts(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until timestamptz
);

-- A shared window also bounds anonymous creation without collecting visitor identities.
CREATE TABLE public.bamboo_write_limit (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  window_start timestamptz NOT NULL DEFAULT clock_timestamp(),
  writes integer NOT NULL DEFAULT 0 CHECK (writes BETWEEN 0 AND 10)
);
INSERT INTO public.bamboo_write_limit (id) VALUES (true);

ALTER TABLE public.bamboo_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bamboo_post_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bamboo_write_limit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.bamboo_posts, public.bamboo_post_secrets, public.bamboo_write_limit
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bamboo_posts TO anon, authenticated;
CREATE POLICY "anyone can read bamboo posts" ON public.bamboo_posts
  FOR SELECT TO anon, authenticated USING (true);

CREATE FUNCTION public.write_bamboo_post(
  p_action text,
  p_password text,
  p_title text DEFAULT NULL,
  p_content text DEFAULT NULL,
  p_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_post public.bamboo_posts%ROWTYPE;
  v_secret public.bamboo_post_secrets%ROWTYPE;
  v_limit public.bamboo_write_limit%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_moods text[] := ARRAY[
    '화난', '슬픈', '신난', '졸린', '배고픈', '행복한', '수줍은', '억울한',
    '용감한', '느긋한', '설레는', '당황한', '심심한', '진지한', '외로운', '뿌듯한'
  ];
  v_champions text[] := ARRAY[
    '가렌', '갈리오', '그라가스', '그웬', '나르', '나미', '니코', '다리우스',
    '럭스', '레오나', '룰루', '리 신', '마스터 이', '말파이트', '모르가나', '바드',
    '베이가', '브라움', '블리츠크랭크', '뽀삐', '세트', '소나', '소라카', '쓰레쉬',
    '아리', '아무무', '애니', '애쉬', '야스오', '오른', '유미', '이즈리얼',
    '자크', '제드', '조이', '진', '징크스', '케이틀린', '티모', '판테온'
  ];
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('create', 'update', 'delete')
    OR p_password IS NULL OR p_password !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF p_action IN ('create', 'update') AND (
    p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 80 OR
    p_content IS NULL OR char_length(btrim(p_content)) NOT BETWEEN 1 AND 4000
  ) THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  IF p_action = 'create' THEN
    SELECT * INTO v_limit FROM public.bamboo_write_limit WHERE id = true FOR UPDATE;
    IF v_limit.window_start <= v_now - interval '1 minute' THEN
      v_limit.window_start := v_now;
      v_limit.writes := 0;
    END IF;
    IF v_limit.writes >= 10 THEN
      RETURN jsonb_build_object('status', 'rate_limited');
    END IF;
    UPDATE public.bamboo_write_limit
      SET window_start = v_limit.window_start, writes = v_limit.writes + 1 WHERE id = true;

    INSERT INTO public.bamboo_posts (nickname, title, content)
    VALUES (
      v_moods[1 + floor(random() * array_length(v_moods, 1))::integer] || ' ' ||
      v_champions[1 + floor(random() * array_length(v_champions, 1))::integer],
      btrim(p_title), btrim(p_content)
    ) RETURNING * INTO v_post;
    INSERT INTO public.bamboo_post_secrets (post_id, password_hash)
      VALUES (v_post.id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
    RETURN jsonb_build_object('status', 'ok', 'post', to_jsonb(v_post));
  END IF;

  -- Serialize guesses across requests and instances; never return the hash to a client.
  SELECT * INTO v_secret FROM public.bamboo_post_secrets WHERE post_id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  v_now := clock_timestamp();
  IF v_secret.locked_until > v_now THEN
    RETURN jsonb_build_object('status', 'locked');
  END IF;
  IF v_secret.locked_until IS NOT NULL THEN
    v_secret.failed_attempts := 0;
  END IF;
  IF extensions.crypt(p_password, v_secret.password_hash) <> v_secret.password_hash THEN
    v_secret.failed_attempts := v_secret.failed_attempts + 1;
    UPDATE public.bamboo_post_secrets
      SET failed_attempts = v_secret.failed_attempts,
          locked_until = CASE WHEN v_secret.failed_attempts >= 5 THEN v_now + interval '15 minutes' END
      WHERE post_id = p_id;
    -- Return, rather than raise: failed attempts must be committed by PostgREST.
    RETURN jsonb_build_object('status', CASE WHEN v_secret.failed_attempts >= 5 THEN 'locked' ELSE 'wrong_password' END);
  END IF;

  IF p_action = 'delete' THEN
    DELETE FROM public.bamboo_posts WHERE id = p_id;
    RETURN jsonb_build_object('status', 'ok');
  END IF;
  UPDATE public.bamboo_post_secrets SET failed_attempts = 0, locked_until = NULL WHERE post_id = p_id;
  UPDATE public.bamboo_posts
    SET title = btrim(p_title), content = btrim(p_content), updated_at = clock_timestamp()
    WHERE id = p_id RETURNING * INTO v_post;
  RETURN jsonb_build_object('status', 'ok', 'post', to_jsonb(v_post));
END;
$$;

REVOKE ALL ON FUNCTION public.write_bamboo_post(text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.write_bamboo_post(text, text, text, text, uuid) TO anon, authenticated;

COMMIT;
