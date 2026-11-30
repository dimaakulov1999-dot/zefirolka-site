export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // --- API: Получить актуальный список товаров ---
    if (path === '/api/products' && request.method === 'GET') {
      try {
        const data = await env.ZEFIROLKA_KV.get('products');
        return new Response(data || 'null', {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // --- API: Проверка авторизации для защищённых роутов ---
    const isAuthorized = () => {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const expected = env.ADMIN_PASSWORD || 'zefir2026';
      return token && token === expected;
    };

    // --- API: Проверка пароля при входе в админку ---
    if (path === '/api/login' && request.method === 'POST') {
      try {
        const body = await request.json();
        const expected = env.ADMIN_PASSWORD || 'zefir2026';
        if (body.password && body.password === expected) {
          return new Response(JSON.stringify({ ok: true }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: false, error: 'Неверный пароль' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: 'Ошибка запроса' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // --- API: Сохранить весь каталог товаров в KV ---
    if (path === '/api/products' && request.method === 'POST') {
      if (!isAuthorized()) {
        return new Response(JSON.stringify({ error: 'Ошибка доступа: неверный пароль' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      try {
        const products = await request.json();
        if (!Array.isArray(products)) {
          return new Response(JSON.stringify({ error: 'Ожидается массив товаров' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
        await env.ZEFIROLKA_KV.put('products', JSON.stringify(products));
        return new Response(JSON.stringify({ ok: true, count: products.length }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // --- API: Загрузка фотографии с телефона/ПК прямо в Cloudflare KV ---
    if (path === '/api/upload' && request.method === 'POST') {
      if (!isAuthorized()) {
        return new Response(JSON.stringify({ error: 'Ошибка доступа: неверный пароль' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      try {
        const formData = await request.formData();
        const file = formData.get('file');
        if (!file || typeof file === 'string') {
          return new Response(JSON.stringify({ error: 'Файл не передан' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        const arrayBuffer = await file.arrayBuffer();
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
        const fileId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const key = `img:${fileId}`;

        await env.ZEFIROLKA_KV.put(key, arrayBuffer, {
          metadata: { contentType: file.type || 'image/jpeg' },
        });

        return new Response(JSON.stringify({ ok: true, url: `/uploads/${fileId}` }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // --- Раздача загруженных через админку фотографий (/uploads/...) ---
    if (path.startsWith('/uploads/') && request.method === 'GET') {
      const fileId = path.replace('/uploads/', '');
      const { value, metadata } = await env.ZEFIROLKA_KV.getWithMetadata(`img:${fileId}`, 'arrayBuffer');
      if (!value) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(value, {
        headers: {
          ...corsHeaders,
          'Content-Type': (metadata && metadata.contentType) || 'image/jpeg',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // --- Все остальные запросы отдаём из статических ассетов (index.html, admin.html, images/...) ---
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
