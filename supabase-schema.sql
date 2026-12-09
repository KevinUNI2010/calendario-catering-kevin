-- ==============================================================================
-- SCHEMA SUPABASE PARA CALENDARIO DE LOCALES (CON SEGURIDAD RLS Y VERIFICACIÓN RPC)
-- Ejecuta este script en el "SQL Editor" de tu proyecto en Supabase (https://supabase.com)
-- ==============================================================================

-- 0. Habilitar extensión criptográfica
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tabla de Locales
CREATE TABLE IF NOT EXISTS public.locales (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color_id TEXT DEFAULT 'peacock',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Asegurar columnas en caso de que la tabla ya existía con esquema previo
ALTER TABLE public.locales ADD COLUMN IF NOT EXISTS color_id TEXT DEFAULT 'peacock';
ALTER TABLE public.locales ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- 2. Tabla de Eventos del Calendario
CREATE TABLE IF NOT EXISTS public.events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  local_id TEXT REFERENCES public.locales(id) ON DELETE CASCADE,
  local_name TEXT NOT NULL,
  color_id TEXT DEFAULT 'peacock',
  start_date TIMESTAMPTZ NOT NULL,
  end_date TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN DEFAULT false,
  attendees JSONB DEFAULT '[]'::jsonb,
  reminders JSONB DEFAULT '[]'::jsonb,
  notes TEXT,
  dish JSONB,
  status TEXT DEFAULT 'confirmed',
  created_by TEXT DEFAULT 'kevin.zambrano.inteligencia@gmail.com',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Asegurar columnas en caso de que la tabla events ya existía previamente
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS dish JSONB;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS attendees JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS reminders JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'confirmed';
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS created_by TEXT DEFAULT 'kevin.zambrano.inteligencia@gmail.com';
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- 3. Tabla de Opciones de Menú
CREATE TABLE IF NOT EXISTS public.menu_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Tabla de Lista Blanca de Administradores
CREATE TABLE IF NOT EXISTS public.admin_emails (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 5. Tabla de Clientes / Espectadores con PIN
CREATE TABLE IF NOT EXISTS public.clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pin TEXT NOT NULL,
  allowed_locales JSONB DEFAULT '[]'::jsonb,
  role TEXT DEFAULT 'dueño',
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Asegurar columnas en caso de que la tabla clients ya existía
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS allowed_locales JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'dueño';

-- 6. Tabla de Registro de Correos y Recordatorios
CREATE TABLE IF NOT EXISTS public.email_logs (
  id TEXT PRIMARY KEY,
  event_id TEXT,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  trigger_type TEXT DEFAULT 'automatic'
);

-- 7. Funciones de Seguridad y Helper RLS
-- Verifica si el usuario actual autenticado con Google es administrador mediante la tabla protegida
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_emails
    WHERE LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );
$$;

-- RPC Seguro para Validar PIN con protección anti-fuerza bruta
CREATE OR REPLACE FUNCTION public.verify_client_pin(p_pin TEXT)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client RECORD;
  v_clean_pin TEXT;
BEGIN
  v_clean_pin := trim(COALESCE(p_pin, ''));
  IF length(v_clean_pin) < 4 OR length(v_clean_pin) > 12 THEN
    PERFORM pg_sleep(0.3); -- Retardo intencional contra escaneo automatizado
    RETURN NULL;
  END IF;

  SELECT id, name, role, allowed_locales
  INTO v_client
  FROM public.clients
  WHERE pin = v_clean_pin
     OR pin = encode(digest(v_clean_pin, 'sha256'), 'hex')
  LIMIT 1;

  IF FOUND THEN
    RETURN json_build_object(
      'id', v_client.id,
      'name', v_client.name,
      'role', COALESCE(v_client.role, 'dueño'),
      'allowed_locales', COALESCE(v_client.allowed_locales, '[]'::jsonb)
    )::jsonb;
  ELSE
    PERFORM pg_sleep(0.3); -- Retardo intencional ante intento fallido
    RETURN NULL;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_client_pin(TEXT) TO anon, authenticated;

-- RPC Seguro Multi-inquilino: Retorna ÚNICAMENTE los eventos de los locales asignados al cliente
CREATE OR REPLACE FUNCTION public.get_events_for_client(p_pin TEXT)
RETURNS SETOF public.events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client RECORD;
  v_clean_pin TEXT;
BEGIN
  v_clean_pin := trim(COALESCE(p_pin, ''));
  IF length(v_clean_pin) < 4 THEN
    PERFORM pg_sleep(0.2);
    RETURN;
  END IF;

  SELECT id, allowed_locales
  INTO v_client
  FROM public.clients
  WHERE pin = v_clean_pin
     OR pin = encode(digest(v_clean_pin, 'sha256'), 'hex')
  LIMIT 1;

  IF NOT FOUND THEN
    PERFORM pg_sleep(0.3);
    RETURN;
  END IF;

  -- Devolver únicamente los eventos de los locales permitidos
  RETURN QUERY
  SELECT * FROM public.events
  WHERE local_id = ANY(ARRAY(SELECT jsonb_array_elements_text(v_client.allowed_locales)))
  ORDER BY start_date ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_events_for_client(TEXT) TO anon, authenticated;

-- 8. Habilitar Row Level Security (RLS) en todas las tablas
ALTER TABLE public.locales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

-- 9. Políticas RLS seguras

-- Locales: lectura pública para que la app cargue; edición exclusiva de admins
DROP POLICY IF EXISTS "Permitir lectura publica de locales" ON public.locales;
DROP POLICY IF EXISTS "Permitir escritura publica de locales" ON public.locales;
DROP POLICY IF EXISTS "locales_select_all" ON public.locales;
DROP POLICY IF EXISTS "locales_admin_modify" ON public.locales;
CREATE POLICY "locales_select_all" ON public.locales FOR SELECT USING (true);
CREATE POLICY "locales_admin_modify" ON public.locales FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Eventos: lectura abierta para visualización (app, celular, fichas PDF); modificación y borrado exclusivo para administradores autenticados (Google OAuth).
DROP POLICY IF EXISTS "Permitir lectura publica de eventos" ON public.events;
DROP POLICY IF EXISTS "Permitir escritura publica de eventos" ON public.events;
DROP POLICY IF EXISTS "events_select_all" ON public.events;
DROP POLICY IF EXISTS "events_admin_modify" ON public.events;
DROP POLICY IF EXISTS "events_admin_all" ON public.events;
DROP POLICY IF EXISTS "events_anon_all" ON public.events;
DROP POLICY IF EXISTS "events_select_read" ON public.events;
DROP POLICY IF EXISTS "events_admin_write_only" ON public.events;
CREATE POLICY "events_select_read" ON public.events FOR SELECT USING (true);
CREATE POLICY "events_admin_write_only" ON public.events FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Menú: lectura pública; modificación exclusiva de administradores
DROP POLICY IF EXISTS "menu_items_select_all" ON public.menu_items;
DROP POLICY IF EXISTS "menu_items_admin_modify" ON public.menu_items;
DROP POLICY IF EXISTS "menu_items_select_read" ON public.menu_items;
DROP POLICY IF EXISTS "menu_items_admin_write_only" ON public.menu_items;
CREATE POLICY "menu_items_select_read" ON public.menu_items FOR SELECT USING (true);
CREATE POLICY "menu_items_admin_write_only" ON public.menu_items FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Admin Emails: un usuario autenticado puede leer si es admin o si es su propio correo; modificación solo por admin
DROP POLICY IF EXISTS "admin_emails_select" ON public.admin_emails;
DROP POLICY IF EXISTS "admin_emails_admin_modify" ON public.admin_emails;
CREATE POLICY "admin_emails_select" ON public.admin_emails FOR SELECT 
  USING (public.is_admin() OR LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));
CREATE POLICY "admin_emails_admin_modify" ON public.admin_emails FOR ALL 
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Clientes con PIN: TOTALMENTE PROTEGIDO de consultas anónimas.
-- Solo administradores autenticados pueden ver o gestionar la tabla.
-- Los clientes normales se autentican usando verify_client_pin(p_pin).
DROP POLICY IF EXISTS "clients_admin_all" ON public.clients;
CREATE POLICY "clients_admin_all" ON public.clients FOR ALL 
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Logs de Correos: restringido a administradores
DROP POLICY IF EXISTS "Permitir lectura publica de logs" ON public.email_logs;
DROP POLICY IF EXISTS "Permitir insercion publica de logs" ON public.email_logs;
DROP POLICY IF EXISTS "email_logs_admin_all" ON public.email_logs;
CREATE POLICY "email_logs_admin_all" ON public.email_logs FOR ALL 
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 10. Habilitar Supabase Realtime
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'locales') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.locales;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'events') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.events;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'menu_items') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.menu_items;
  END IF;
END $$;

-- 11. Datos Iniciales de Administrador
INSERT INTO public.admin_emails (email)
SELECT 'kevin.zambrano.inteligencia@gmail.com'
WHERE NOT EXISTS (
  SELECT 1 FROM public.admin_emails WHERE LOWER(email) = 'kevin.zambrano.inteligencia@gmail.com'
);

-- 12. Tabla de Auditoría y Cuotas para Asistente IA (RAG)
CREATE TABLE IF NOT EXISTS public.rag_query_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_identifier TEXT NOT NULL,
  user_name TEXT NOT NULL,
  user_role TEXT NOT NULL DEFAULT 'dueño',
  prompt TEXT NOT NULL,
  response TEXT NOT NULL,
  has_chart BOOLEAN DEFAULT false,
  chart_data JSONB DEFAULT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.rag_query_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rag_logs_admin_all" ON public.rag_query_logs;
CREATE POLICY "rag_logs_admin_all" ON public.rag_query_logs 
  FOR ALL 
  USING (public.is_admin()) 
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "rag_logs_insert_all" ON public.rag_query_logs;
CREATE POLICY "rag_logs_insert_all" ON public.rag_query_logs 
  FOR INSERT 
  WITH CHECK (true);

-- Función para consultar cuántas consultas le quedan al usuario hoy (Límite: 10/día para no-admins)
CREATE OR REPLACE FUNCTION public.get_rag_remaining_quota(p_user_id TEXT, p_role TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT;
  v_limit INT := 10;
BEGIN
  IF p_role = 'admin' THEN
    RETURN 999999; -- Consultas ilimitadas para administradores
  END IF;

  SELECT COUNT(*) INTO v_count
  FROM public.rag_query_logs
  WHERE user_identifier = p_user_id
    AND created_at >= (now() AT TIME ZONE 'utc')::date;

  RETURN GREATEST(0, v_limit - v_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_rag_remaining_quota(TEXT, TEXT) TO anon, authenticated;

-- Función segura para registrar la consulta de RAG verificando cuota
CREATE OR REPLACE FUNCTION public.log_rag_query(
  p_user_id TEXT,
  p_user_name TEXT,
  p_user_role TEXT,
  p_prompt TEXT,
  p_response TEXT,
  p_has_chart BOOLEAN DEFAULT false,
  p_chart_data JSONB DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_remaining INT;
BEGIN
  v_remaining := public.get_rag_remaining_quota(p_user_id, p_user_role);

  IF p_user_role != 'admin' AND v_remaining <= 0 THEN
    RETURN json_build_object(
      'allowed', false,
      'remaining', 0,
      'error', 'Has alcanzado tu límite de 10 consultas diarias. Tu cuota se renovará mañana.'
    )::jsonb;
  END IF;

  INSERT INTO public.rag_query_logs (
    user_identifier, user_name, user_role, prompt, response, has_chart, chart_data
  ) VALUES (
    p_user_id, p_user_name, p_user_role, p_prompt, p_response, p_has_chart, p_chart_data
  );

  IF p_user_role != 'admin' THEN
    v_remaining := v_remaining - 1;
  END IF;

  RETURN json_build_object(
    'allowed', true,
    'remaining', v_remaining
  )::jsonb;
END;
$$;

GRANT EXECUTE ON FUNCTION public.log_rag_query(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB) TO anon, authenticated;

-- ==============================================================================
-- 13. MÓDULO DE REPARTICIÓN DIARIA DE PERSONAL (COCINEROS Y MOZOS)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.staff_members (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mozo' CHECK (role IN ('cocinero', 'mozo')),
  phone TEXT DEFAULT '',
  photo_url TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.staff_members ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_staff_members_role_active ON public.staff_members (role, is_active);

DO $$
DECLARE
  v_local_id_type TEXT;
BEGIN
  SELECT data_type INTO v_local_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'locales'
    AND column_name = 'id';

  IF v_local_id_type = 'uuid' THEN
    EXECUTE '
      CREATE TABLE IF NOT EXISTS public.staff_assignments (
        id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
        work_date DATE NOT NULL DEFAULT CURRENT_DATE,
        staff_id UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
        local_id UUID NOT NULL REFERENCES public.locales(id) ON DELETE CASCADE,
        assigned_role TEXT NOT NULL CHECK (assigned_role IN (''cocinero'', ''mozo'')),
        pos_x NUMERIC(5,2) NOT NULL DEFAULT 50,
        pos_y NUMERIC(5,2) NOT NULL DEFAULT 50,
        notes TEXT DEFAULT '''',
        created_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        UNIQUE (work_date, staff_id)
      )';
  ELSE
    EXECUTE '
      CREATE TABLE IF NOT EXISTS public.staff_assignments (
        id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
        work_date DATE NOT NULL DEFAULT CURRENT_DATE,
        staff_id UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
        local_id TEXT NOT NULL REFERENCES public.locales(id) ON DELETE CASCADE,
        assigned_role TEXT NOT NULL CHECK (assigned_role IN (''cocinero'', ''mozo'')),
        pos_x NUMERIC(5,2) NOT NULL DEFAULT 50,
        pos_y NUMERIC(5,2) NOT NULL DEFAULT 50,
        notes TEXT DEFAULT '''',
        created_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT timezone(''utc''::text, now()) NOT NULL,
        UNIQUE (work_date, staff_id)
      )';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_assignments_work_date ON public.staff_assignments (work_date);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_local_date ON public.staff_assignments (local_id, work_date);

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_members_admin_all" ON public.staff_members;
CREATE POLICY "staff_members_admin_all" ON public.staff_members
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "staff_assignments_admin_all" ON public.staff_assignments;
CREATE POLICY "staff_assignments_admin_all" ON public.staff_assignments
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'staff_members') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_members;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'staff_assignments') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_assignments;
  END IF;
END $$;

INSERT INTO public.staff_members (name, role)
SELECT v.name, v.role
FROM (VALUES
  ('Colla', 'mozo'),
  ('Diego', 'mozo'),
  ('Antoni', 'mozo'),
  ('Grecia', 'mozo'),
  ('Astrid', 'mozo'),
  ('Kelly', 'mozo'),
  ('Gemelo 1', 'mozo'),
  ('Gemelo 2', 'mozo'),
  ('Tommy', 'mozo'),
  ('Prima de Tommy', 'mozo'),
  ('Alexa', 'mozo'),
  ('Treicy', 'mozo'),
  ('Shantal', 'mozo'),
  ('Nicolas', 'mozo'),
  ('Mishel', 'mozo'),
  ('Amiga de Antoni', 'mozo'),
  ('Adams', 'mozo'),
  ('José', 'cocinero'),
  ('Pepe', 'cocinero'),
  ('Luis', 'cocinero'),
  ('Rosa', 'cocinero'),
  ('Mateo', 'cocinero'),
  ('José D.', 'cocinero'),
  ('Carlos', 'cocinero'),
  ('María', 'cocinero'),
  ('Juan', 'cocinero'),
  ('Ana', 'cocinero'),
  ('Pedro', 'cocinero'),
  ('Lucía', 'cocinero'),
  ('Gabriel', 'cocinero'),
  ('Elena', 'cocinero'),
  ('Marco', 'cocinero')
) AS v(name, role)
WHERE NOT EXISTS (SELECT 1 FROM public.staff_members LIMIT 1);
