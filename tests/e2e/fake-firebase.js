// e2e テスト用の Firebase 代替（Googleログインと Firestore の1ドキュメントをメモリ上で再現）
(function () {
  const st = (window.__fake = { user: null, doc: null, authCb: null, snapCbs: [], writes: [] });
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function emit() {
    const d = st.doc;
    st.snapCbs.forEach((cb) => cb({ exists: !!d, data: () => clone(d) }));
  }
  window.__fakeEmitRemote = (patch) => { st.doc = { ...(st.doc || {}), ...patch }; emit(); };
  const auth = () => ({
    onAuthStateChanged(cb) { st.authCb = cb; setTimeout(() => cb(st.user), 0); },
    signInWithPopup() { st.user = { uid: 'u1', displayName: 'テストユーザー', email: 'test@example.com', photoURL: '' }; setTimeout(() => st.authCb(st.user), 0); return Promise.resolve(); },
    signOut() { st.user = null; st.authCb(null); return Promise.resolve(); },
  });
  auth.GoogleAuthProvider = function () {};
  window.firebase = {
    initializeApp() {},
    auth,
    firestore: () => ({
      collection: () => ({
        doc: () => ({
          set(data, opts) {
            st.writes.push({ data: clone(data), opts });
            st.doc = opts && opts.merge ? { ...(st.doc || {}), ...clone(data) } : clone(data);
            setTimeout(emit, 0);
            return Promise.resolve();
          },
          onSnapshot(cb) {
            st.snapCbs.push(cb);
            setTimeout(() => cb({ exists: !!st.doc, data: () => clone(st.doc) }), 0);
            return () => { st.snapCbs = st.snapCbs.filter((x) => x !== cb); };
          },
        }),
      }),
    }),
  };
})();
