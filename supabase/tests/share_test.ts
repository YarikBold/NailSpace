// Offline integration test. Telegram and storage are stubbed, network access is not needed.
Deno.test('Sharing prepares a JPEG for the master, self delivery requires an explicit request', async () => {
  const env = {
    TELEGRAM_CHAT_ID: '777',
    TELEGRAM_BOT_TOKEN: 'test',
    SUPABASE_URL: 'https://test.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'fake',
  };
  const prev = Object.keys(env).map((key) => [key, Deno.env.get(key)] as const);
  const fetchOriginal = globalThis.fetch;
  const start = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const calls: string[] = [];
  function expect(ok: unknown) {
    if (!ok) throw Error('Unexpected request or response');
  }
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
      if (path.startsWith('/rest/v1/')) {
        if (path.endsWith('/slots'))
          return Response.json([
            { slot_time: start + 'T15:15:00+03:00', status: 'available', hot: { v: 10 } },
          ]);
        if (path.endsWith('/services')) return Response.json([{ duration_hours: 1, is_active: true }]);
        return Response.json([]);
      }
      if (path.startsWith('/storage/v1/object/list/')) return Response.json([]);
      if (path.startsWith('/storage/v1/object/sign/'))
        return Response.json({ signedURL: '/signed/test.jpg' });
      if (path.startsWith('/storage/v1/object/nailspace-private/shares/'))
        return Response.json({ Key: 'test.jpg' });
      if (path.endsWith('/savePreparedInlineMessage')) {
        const data = JSON.parse(String(init?.body));
        expect(
          data.user_id === 777 && data.allow_user_chats && data.allow_channel_chats && data.allow_group_chats,
        );
        expect(data.result.type === 'photo' && data.result.photo_url.includes('test.jpg'));
        expect(data.result.reply_markup.inline_keyboard[0][0].url.endsWith('?start=book'));
        expect(data.result.reply_markup.inline_keyboard[0][0].style === 'success');
        calls.push('prepared');
        return Response.json({ ok: true, result: { id: 'prepared' } });
      }
      if (path.endsWith('/sendPhoto')) {
        const body = init?.body;
        expect(
          body instanceof FormData && body.get('chat_id') === '777' && body.get('photo') instanceof Blob,
        );
        calls.push('self');
        return Response.json({ ok: true });
      }
      throw Error('Unexpected destination');
    };
    const { shareCard } = await import('../functions/telegram_webhook/channel.ts');
    const post = {
      start,
      period: 1,
      cover: 'data:image/jpeg;base64,/9j/2Q==',
      snapshot: start + ' 15:15 −10%',
      chat_id: '999',
    };
    let stale = false;
    try {
      await shareCard({ ...post, snapshot: 'stale' });
    } catch (e) {
      stale = String(e).includes('Окна изменились');
    }
    expect(stale && calls.length === 0);
    expect((await shareCard(post)).id === 'prepared');
    expect(calls.join() === 'prepared');
    expect((await shareCard({ ...post, toSelf: true })).sent);
    expect(calls.join() === 'prepared,self');
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const [key, value] of prev)
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
  }
});
