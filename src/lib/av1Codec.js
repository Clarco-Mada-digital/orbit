// ---------------------------------------------------------------------------
// « Ce type de média est-il de l'AV1 ? » — logique PURE.
//
// Sous Linux, Orbit annonce aux pages qu'il ne lit pas l'AV1 (voir
// electron/media-codecs-preload.cjs, qui recopie cette fonction : un preload
// sandboxé ne peut pas importer de module local). Le site choisit alors VP9
// ou H.264, que les pilotes VA-API décodent sans faute.
//
// Pourquoi : des pilotes annoncent un décodage AV1 matériel qui plante
// (Intel Tiger Lake, pilote iHD 24.1 : « vaEndPicture failed, internal
// decoding error » à chaque image clé). Chromium se rattrape en logiciel la
// plupart du temps, mais pas toujours au milieu d'un flux à qualité variable
// (Messenger, Facebook) : la vidéo s'arrête sur « flux illisible ».
//
// Reconnaît le type MIME « video/av1 » et les codecs « av01.* » (y compris
// dans une liste « codecs="av01.0.08M.08, opus" »). Testé par
// test/av1Codec.test.js.
// ---------------------------------------------------------------------------
export function isAv1Type(type) {
  const value = String(type || '').toLowerCase();
  if (/^\s*video\/av1\b/.test(value)) return true;
  const codecs = /codecs\s*=\s*"?([^";]*)/.exec(value);
  if (!codecs) return false;
  return codecs[1].split(',').some((codec) => /^\s*av01(\.|\s*$)/.test(codec));
}
