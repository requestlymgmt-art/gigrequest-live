-- Supabase Schema for Live Music Song Request & Tipping Platform

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  band_name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  bio TEXT DEFAULT '',
  genre TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  currency TEXT DEFAULT 'USD',
  default_min_tip NUMERIC(10,2) DEFAULT 5.00,
  allow_custom_song_requests BOOLEAN DEFAULT TRUE,
  custom_request_price NUMERIC(10,2) DEFAULT 10.00,
  accepting_requests BOOLEAN DEFAULT TRUE,
  stripe_publishable_key TEXT DEFAULT '',
  stripe_account_id TEXT DEFAULT '',
  stripe_connected BOOLEAN DEFAULT FALSE,
  venmo_handle TEXT DEFAULT '',
  cashapp_handle TEXT DEFAULT '',
  instagram_handle TEXT DEFAULT '',
  announcement_banner TEXT DEFAULT '🎵 Welcome! Scan, choose a song from our live setlist, and make a request with your message!',
  active_event_id UUID,
  profile_type TEXT DEFAULT 'band',
  venue_pin TEXT DEFAULT '',
  active_performer_id UUID,
  next_performer_name TEXT DEFAULT '',
  next_performer_time TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe migrations for existing databases
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_type TEXT DEFAULT 'band';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS venue_pin TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS active_performer_id UUID;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS next_performer_name TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS next_performer_time TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS active_singer_id UUID;
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS payout_status TEXT DEFAULT 'split';
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS stripe_transfer_id TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS public.band_singers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  band_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  song_ids JSONB DEFAULT '[]'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  band_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT UNIQUE NOT NULL,
  subscription JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  band_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  genre TEXT DEFAULT '',
  price NUMERIC(10,2) NOT NULL DEFAULT 5.00,
  is_active BOOLEAN DEFAULT TRUE,
  note TEXT DEFAULT '',
  times_requested INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  band_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  song_title TEXT NOT NULL,
  song_artist TEXT DEFAULT '',
  fan_name TEXT DEFAULT 'Anonymous Fan',
  fan_message TEXT DEFAULT '',
  song_price NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  tip_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  fan_fee NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  total_paid NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  currency TEXT DEFAULT 'USD',
  status TEXT DEFAULT 'pending',
  payment_status TEXT DEFAULT 'paid',
  payment_method TEXT DEFAULT 'stripe',
  stripe_payment_id TEXT DEFAULT '',
  payout_status TEXT DEFAULT 'split',
  stripe_transfer_id TEXT DEFAULT '',
  event_id UUID,
  is_pinned BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  played_at TIMESTAMPTZ
);

-- Unique constraint ensuring one real Stripe payment never produces duplicate song requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_stripe_payment_id_unique 
  ON public.requests (stripe_payment_id) 
  WHERE stripe_payment_id IS NOT NULL AND stripe_payment_id != '';

CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  band_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Live Set',
  venue TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'live',
  started_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Public profiles are viewable by everyone') THEN
    CREATE POLICY "Public profiles are viewable by everyone" ON public.profiles FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Users can insert their own profile') THEN
    CREATE POLICY "Users can insert their own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Users can update their own profile') THEN
    CREATE POLICY "Users can update their own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Active songs are viewable by everyone') THEN
    CREATE POLICY "Active songs are viewable by everyone" ON public.songs FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners can insert their own songs') THEN
    CREATE POLICY "Band owners can insert their own songs" ON public.songs FOR INSERT WITH CHECK (auth.uid() = band_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners can update their own songs') THEN
    CREATE POLICY "Band owners can update their own songs" ON public.songs FOR UPDATE USING (auth.uid() = band_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners can delete their own songs') THEN
    CREATE POLICY "Band owners can delete their own songs" ON public.songs FOR DELETE USING (auth.uid() = band_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners and fans can view requests') THEN
    CREATE POLICY "Band owners and fans can view requests" ON public.requests FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Anyone can insert requests') THEN
    CREATE POLICY "Anyone can insert requests" ON public.requests FOR INSERT WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners can update requests') THEN
    CREATE POLICY "Band owners can update requests" ON public.requests FOR UPDATE USING (auth.uid() = band_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band owners can delete requests') THEN
    CREATE POLICY "Band owners can delete requests" ON public.requests FOR DELETE USING (auth.uid() = band_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Admins and owners can delete profiles') THEN
    CREATE POLICY "Admins and owners can delete profiles" ON public.profiles FOR DELETE USING (true);
  END IF;
END $$;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Push subscriptions are readable') THEN
    CREATE POLICY "Push subscriptions are readable" ON public.push_subscriptions FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Anyone can upsert push subscriptions') THEN
    CREATE POLICY "Anyone can upsert push subscriptions" ON public.push_subscriptions FOR INSERT WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Anyone can update push subscriptions') THEN
    CREATE POLICY "Anyone can update push subscriptions" ON public.push_subscriptions FOR UPDATE USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Anyone can delete push subscriptions') THEN
    CREATE POLICY "Anyone can delete push subscriptions" ON public.push_subscriptions FOR DELETE USING (true);
  END IF;
END $$;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'App settings are readable') THEN
    CREATE POLICY "App settings are readable" ON public.app_settings FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'App settings are insertable') THEN
    CREATE POLICY "App settings are insertable" ON public.app_settings FOR INSERT WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'App settings are updatable') THEN
    CREATE POLICY "App settings are updatable" ON public.app_settings FOR UPDATE USING (true);
  END IF;
END $$;

ALTER TABLE public.band_singers ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Band singers are viewable by everyone') THEN
    CREATE POLICY "Band singers are viewable by everyone" ON public.band_singers FOR SELECT USING (true);
  END IF;
  DROP POLICY IF EXISTS "Band owners can insert their own singers" ON public.band_singers;
  CREATE POLICY "Band owners can insert their own singers" ON public.band_singers
    FOR INSERT WITH CHECK (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = band_id AND (p.user_id = auth.uid() OR p.id = auth.uid()))
    );
  DROP POLICY IF EXISTS "Band owners can update their own singers" ON public.band_singers;
  CREATE POLICY "Band owners can update their own singers" ON public.band_singers
    FOR UPDATE USING (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = band_id AND (p.user_id = auth.uid() OR p.id = auth.uid()))
    );
  DROP POLICY IF EXISTS "Band owners can delete their own singers" ON public.band_singers;
  CREATE POLICY "Band owners can delete their own singers" ON public.band_singers
    FOR DELETE USING (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = band_id AND (p.user_id = auth.uid() OR p.id = auth.uid()))
    );
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.requests;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;
