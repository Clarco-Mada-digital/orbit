// Système VISÉ par le paquet, pour les exclusions de `build.files`.
//
// La macro `${platform}` d'electron-builder désigne la machine qui compile :
// un paquet Windows fait depuis Linux partait donc sans moteur vocal.
module.exports = async ({ electronPlatformName }) => {
  process.env.ORBIT_TARGET = electronPlatformName;
};
