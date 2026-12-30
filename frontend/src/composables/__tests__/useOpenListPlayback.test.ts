import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileItem } from '@/api/file'
import { useOpenListPlayback } from '../useOpenListPlayback'

const mocks = vi.hoisted(() => ({
  launchMpv: vi.fn(),
  openInBrowser: vi.fn(),
  copyDirectUrl: vi.fn(),
  elWarning: vi.fn(),
  elInfo: vi.fn(),
  elMessage: vi.fn(),
}))

const openListState = vi.hoisted(() => ({
  config: {
    enabled: true,
    baseUrl: 'https://ol.example.com',
    username: 'ol',
    desktopScheme: 'mpvpcs',
    androidPackage: '',
    iosScheme: '',
    autoMountByUsername: true,
    fallbackMount: '',
    takeoverMode: 'on' as 'off' | 'observe' | 'on',
    accounts: {},
  },
}))

vi.mock('element-plus', () => ({
  ElMessage: Object.assign(mocks.elMessage, {
    warning: mocks.elWarning,
    info: mocks.elInfo,
    success: vi.fn(),
  }),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    activeUid: 1,
    activeAccount: { uid: 1, username: 'alice', nickname: null },
    user: { uid: 1, username: 'alice', nickname: null },
  }),
}))

vi.mock('@/stores/openlist', () => ({
  useOpenListStore: () => openListState,
}))

vi.mock('@/utils/openlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/openlist')>()
  return {
    ...actual,
    launchMpv: mocks.launchMpv,
    openInBrowser: mocks.openInBrowser,
    copyDirectUrl: mocks.copyDirectUrl,
  }
})

function makeFile(overrides: Partial<FileItem> = {}): FileItem {
  return {
    fs_id: 1,
    path: '/Movies/S01E01.mkv',
    server_filename: 'S01E01.mkv',
    size: 1024,
    isdir: 0,
    category: 1,
    server_ctime: 0,
    server_mtime: 0,
    local_ctime: 0,
    local_mtime: 0,
    is_encrypted: false,
    is_encrypted_folder: false,
    ...overrides,
  }
}

describe('useOpenListPlayback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    openListState.config.enabled = true
    openListState.config.takeoverMode = 'on'
    openListState.config.autoMountByUsername = true
    openListState.config.accounts = {}
  })

  it('接管模式（on）下对未加密音视频使用 OpenList 播放并附带同目录字幕', () => {
    const currentDir = ref('/Movies')
    const isSearchMode = ref(false)
    const fileList = ref<FileItem[]>([
      makeFile({ fs_id: 1, path: '/Movies/S01E01.mkv', server_filename: 'S01E01.mkv' }),
      makeFile({ fs_id: 2, path: '/Movies/S01E01.zh.ass', server_filename: 'S01E01.zh.ass' }),
      makeFile({ fs_id: 3, path: '/Movies/S01E02.mkv', server_filename: 'S01E02.mkv' }),
    ])
    const nativePreview = vi.fn()

    const pb = useOpenListPlayback({ currentDir, isSearchMode, fileList })
    pb.playOrPreview(fileList.value[0], nativePreview)

    expect(nativePreview).not.toHaveBeenCalled()
    expect(mocks.launchMpv).toHaveBeenCalledTimes(1)
    expect(mocks.launchMpv.mock.calls[0][0]).toBe('https://ol.example.com/d/alice/Movies/S01E01.mkv')
    expect(mocks.launchMpv.mock.calls[0][4]).toEqual(['https://ol.example.com/d/alice/Movies/S01E01.zh.ass'])
    expect(pb.activeEpisodePlayback.value).toMatchObject({
      dir: '/Movies',
      filename: 'S01E01.mkv',
      playMode: 'mpv',
    })
  })

  it('加密文件与非音视频（如文本）始终走内置预览', () => {
    const currentDir = ref('/Movies')
    const isSearchMode = ref(false)
    const encrypted = makeFile({ fs_id: 10, path: '/Movies/secret.dat', server_filename: 'secret.dat', is_encrypted: true })
    const textFile = makeFile({ fs_id: 11, path: '/Movies/readme.txt', server_filename: 'readme.txt' })
    const fileList = ref<FileItem[]>([encrypted, textFile])
    const nativePreview = vi.fn()

    const pb = useOpenListPlayback({ currentDir, isSearchMode, fileList })
    pb.playOrPreview(encrypted, nativePreview)
    pb.playOrPreview(textFile, nativePreview)

    expect(nativePreview).toHaveBeenCalledTimes(2)
    expect(mocks.launchMpv).not.toHaveBeenCalled()
  })

  it('观察模式（observe）弹提示后仍走内置播放，关闭模式（off）直接走内置播放', () => {
    const currentDir = ref('/Movies')
    const isSearchMode = ref(false)
    const video = makeFile()
    const fileList = ref<FileItem[]>([video])
    const nativePreview = vi.fn()

    const pb = useOpenListPlayback({ currentDir, isSearchMode, fileList })

    openListState.config.takeoverMode = 'observe'
    pb.playOrPreview(video, nativePreview)
    expect(mocks.elMessage).toHaveBeenCalledTimes(1)
    expect(nativePreview).toHaveBeenCalledTimes(1)
    expect(mocks.launchMpv).not.toHaveBeenCalled()

    openListState.config.takeoverMode = 'off'
    pb.playOrPreview(video, nativePreview)
    expect(nativePreview).toHaveBeenCalledTimes(2)
    expect(mocks.launchMpv).not.toHaveBeenCalled()
  })

  it('搜索模式下按文件自身所在目录生成 OpenList 直链', () => {
    const currentDir = ref('/')
    const isSearchMode = ref(true)
    const video = makeFile({ fs_id: 20, path: '/Anime/Season 1/01.mp4', server_filename: '01.mp4' })
    const fileList = ref<FileItem[]>([video])
    const nativePreview = vi.fn()

    const pb = useOpenListPlayback({ currentDir, isSearchMode, fileList })
    pb.playOrPreview(video, nativePreview)

    expect(mocks.launchMpv).toHaveBeenCalledTimes(1)
    expect(mocks.launchMpv.mock.calls[0][0]).toBe('https://ol.example.com/d/alice/Anime/Season%201/01.mp4')
  })
})
