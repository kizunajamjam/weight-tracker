// ストレッチ・モビリティのメニュー（純粋関数とデータ）
// その日の予定（ラン・サッカー・休養）に合わせて、やるメニューを選ぶ。
// 走る前は「動的」（反動をつけて動かしながら温める）、走った後は「静的」（30秒じっと伸ばす）が基本。

export const ROUTINES = Object.freeze({
  preRun: {
    title: 'ラン前の動的ストレッチ', minutes: 5, when: '走る前',
    note: '反動をつけて大きく動かし、体を温めます。じっと伸ばすストレッチは走る前には向きません。',
    items: [
      { name: 'レッグスイング（前後）', amount: '10回×左右', target: '股関節・ハムストリングス', how: '壁や木に手をついて、脚を前後に大きく振る' },
      { name: 'レッグスイング（横）', amount: '10回×左右', target: '内転筋・お尻の横', how: '体の前で脚を左右に振る' },
      { name: '股関節回し', amount: '内回し・外回し 各10回', target: '股関節', how: '膝を高く上げて、外から内・内から外へ大きく回す' },
      { name: 'ウォーキングランジ', amount: '10歩', target: 'お尻・股関節の前', how: '大きく踏み出して腰を落とし、交互に進む' },
      { name: '足首回し・カーフレイズ', amount: '各15回', target: 'ふくらはぎ・足首', how: '足首をよく回してから、かかとの上げ下げ' },
    ],
  },
  postRun: {
    title: 'ラン後のストレッチ', minutes: 8, when: '走った後',
    note: '反動をつけずに、気持ちよく伸びるところで30秒キープ。呼吸は止めない。',
    items: [
      { name: 'ふくらはぎ（膝を伸ばして）', amount: '30秒×左右', target: 'ふくらはぎ', how: '壁を押し、後ろ脚の膝を伸ばしてかかとを床につける' },
      { name: 'ふくらはぎ（膝を曲げて）', amount: '30秒×左右', target: 'ヒラメ筋・アキレス腱', how: '同じ姿勢で後ろ脚の膝を軽く曲げる' },
      { name: 'ハムストリングス', amount: '30秒×左右', target: '太もも裏', how: '片脚を前に出してかかとをつき、背すじを伸ばしたまま前に倒れる' },
      { name: '太もも前', amount: '30秒×左右', target: '太もも前', how: '立って足首を持ち、かかとをお尻に近づける（膝は下向き）' },
      { name: '股関節の前', amount: '30秒×左右', target: '腸腰筋', how: '片膝立ちで、前の膝を曲げながら腰を前へ' },
      { name: 'お尻（4の字）', amount: '30秒×左右', target: 'お尻・梨状筋', how: 'あおむけで足首を反対の膝にのせ、両手で太ももを引き寄せる' },
    ],
  },
  restDay: {
    title: '休養日のモビリティ', minutes: 12, when: '休養日（いつでも）',
    note: '体をほぐして可動域を保つ日。痛みのある部位は無理に伸ばさない。',
    items: [
      { name: 'キャット＆カウ', amount: '10回', target: '背骨・腰', how: '四つばいで背中を丸める・反らすを交互に' },
      { name: '90/90 ヒップスイッチ', amount: '10回', target: '股関節（内・外の回旋）', how: '座って両膝を90度に曲げ、膝を左右に倒す' },
      { name: 'ワールドグレイテストストレッチ', amount: '5回×左右', target: '股関節・胸・ハムストリングス', how: 'ランジの姿勢で手を床につき、上の腕を天井へ開く' },
      { name: '開脚（内転筋）', amount: '30秒×2', target: '内転筋', how: '座って脚を開き、背すじを伸ばして前へ' },
      { name: 'お尻（4の字）', amount: '45秒×左右', target: 'お尻・梨状筋', how: 'あおむけで足首を反対の膝にのせて引き寄せる' },
      { name: '足裏・ふくらはぎをほぐす', amount: '1分×左右', target: '足裏・ふくらはぎ', how: 'テニスボールやフォームローラーで転がす' },
      { name: '胸と背中のひねり', amount: '5回×左右', target: '胸・背中', how: '四つばいで片腕を反対側の脇の下へ通してひねる' },
    ],
  },
  preSoccer: {
    title: '試合前のウォームアップ', minutes: 10, when: 'サッカーの前',
    note: '軽いジョグで温めてから、横・斜めの動きと内転筋を重点的に。最後に短いダッシュで心拍を上げる。',
    items: [
      { name: '軽いジョグ', amount: '3分', target: '全身', how: 'ゆっくり走って体温を上げる' },
      { name: 'レッグスイング（前後・横）', amount: '各10回×左右', target: '股関節・内転筋', how: '大きく脚を振る' },
      { name: 'シコ（相撲スクワット）', amount: '10回', target: '内転筋・股関節', how: '脚を大きく開いて腰を落とし、左右に体重を移す' },
      { name: 'サイドステップ・クロスステップ', amount: '20m×2', target: '横の動き', how: '横向きに進む。慣れたら脚を交差させて' },
      { name: 'ランジ＋ひねり', amount: '10歩', target: 'お尻・体幹', how: '踏み出して腰を落とし、前脚の方へ上半身をひねる' },
      { name: 'ショートダッシュ', amount: '20m×3', target: '心拍・反応', how: '7割→8割→9割と徐々に上げる' },
    ],
  },
  postSoccer: {
    title: '試合後のクールダウン', minutes: 10, when: 'サッカーの後',
    note: '内転筋・ハムストリングスは試合で負担が大きい部位。ていねいに伸ばし、補食（糖質＋タンパク質）も早めに。',
    items: [
      { name: 'ふくらはぎ', amount: '30秒×左右', target: 'ふくらはぎ', how: '壁を押してかかとを床につける' },
      { name: 'ハムストリングス', amount: '30秒×左右', target: '太もも裏', how: '片脚を前に出して前に倒れる' },
      { name: '太もも前', amount: '30秒×左右', target: '太もも前', how: '足首を持ってかかとをお尻へ' },
      { name: '内転筋（開脚・片脚ずつ）', amount: '30秒×左右', target: '内転筋', how: '片脚を横に伸ばし、もう片方の膝を曲げて腰を落とす' },
      { name: '股関節の前', amount: '30秒×左右', target: '腸腰筋', how: '片膝立ちで腰を前へ' },
      { name: 'お尻（4の字）', amount: '30秒×左右', target: 'お尻', how: 'あおむけで足首を反対の膝にのせて引き寄せる' },
    ],
  },
  bedtime: {
    title: '寝る前のストレッチ', minutes: 8, when: '寝る前（毎日）',
    note: '布団やマットの上で、ゆっくり呼吸しながら。強く伸ばさず「気持ちいい」くらいで。体の力が抜けて寝つきが良くなり、回復も進みます。',
    items: [
      { name: '腹式呼吸', amount: '1分', target: '自律神経', how: 'あおむけでお腹に手を当て、鼻から4秒吸ってお腹をふくらませ、口から6秒かけて吐く' },
      { name: '太もも裏・ふくらはぎ（タオル）', amount: '30秒×左右', target: 'ハムストリングス・ふくらはぎ', how: 'あおむけで片足の裏にタオルをかけ、膝を伸ばしたまま脚を天井へ引き上げる' },
      { name: 'お尻（4の字）', amount: '30秒×左右', target: 'お尻・梨状筋', how: 'あおむけで足首を反対の膝にのせ、両手で太ももを胸へ引き寄せる' },
      { name: '膝倒し（腰のひねり）', amount: '30秒×左右', target: '腰・お尻の横', how: 'あおむけで両膝を立て、肩を床につけたまま両膝を横へ倒す' },
      { name: '合せき', amount: '45秒', target: '内転筋・股関節', how: 'あおむけ（または座って）足の裏を合わせ、膝の力を抜いて外へ開く' },
      { name: 'チャイルドポーズ', amount: '45秒', target: '背中・腰', how: '正座から両腕を前に伸ばしておでこを床へ。背中を丸めて深く呼吸' },
      { name: '脚を壁に上げる', amount: '1〜2分', target: '脚のむくみ・ふくらはぎ', how: 'お尻を壁に近づけてあおむけになり、両脚を壁にあずける' },
    ],
  },
});

const RUN_TYPES = ['easy', 'recovery', 'long', 'threshold', 'interval', 'race', 'other'];

/**
 * その日にやるメニュー。
 * @param {string|null} type その日の予定の種類（調整後）。予定がない日は null（休養日）
 * @param {{ ranToday?: boolean }} opts 予定がなくても走った日はラン後のメニューにする
 */
export function routinesFor(type, { ranToday = false } = {}) {
  // 寝る前のストレッチは毎日
  if (type === 'soccer') return ['preSoccer', 'postSoccer', 'bedtime'];
  if (RUN_TYPES.includes(type) || ranToday) return ['preRun', 'postRun', 'bedtime'];
  return ['restDay', 'bedtime'];
}

/** その日のメニューと完了状況 */
export function stretchDay(stretchLog, date, type, opts) {
  const ids = routinesFor(type, opts);
  const done = new Set(stretchLog?.[date] ?? []);
  return { date, ids, done: ids.filter((id) => done.has(id)), minutes: ids.reduce((a, id) => a + ROUTINES[id].minutes, 0) };
}

/** 直近7日（今日を含む）でストレッチをした日数 */
export function stretchStreak(stretchLog, dates) {
  return dates.filter((d) => (stretchLog?.[d] ?? []).length > 0).length;
}
