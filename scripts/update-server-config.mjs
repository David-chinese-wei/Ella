// Shared by CLI publishing and the local release console.
export const UPDATE_SERVER = Object.freeze({
  sshHost: process.env.ELLA_UPDATE_SSH_HOST || 'ella-server',
  origin: 'https://github.com/David-chinese-wei/Ella/releases',
  serverRoot: '/srv/ella-updates',
  updaterHeader: 'EllaUpdater/2',
  channel: 'stable',
})
