import { ref, type Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { dirname, type FileItem } from '@/api/file'
import { useAuthStore } from '@/stores/auth'
import { useOpenListStore } from '@/stores/openlist'
import {
  copyDirectUrl,
  findMatchingSubtitles,
  findNeighborEpisode,
  formatEpisodeLabel,
  getOpenListDirectUrl,
  isMediaFile,
  isVideoFile,
  launchMpv,
  openInBrowser,
  resolveAccountMount,
} from '@/utils/openlist'

export interface ActiveEpisodePlayback {
  dir: string
  filename: string
  playMode: 'mpv' | 'browser'
  cachedFilenames: string[]
}

export interface UseOpenListPlaybackOptions {
  currentDir: Ref<string>
  isSearchMode: Ref<boolean>
  fileList: Ref<FileItem[]>
}

/**
 * 封装网盘页面的 OpenList 播放接管、字幕关联与剧集连播控制逻辑
 */
export function useOpenListPlayback({
  currentDir,
  isSearchMode,
  fileList,
}: UseOpenListPlaybackOptions) {
  const authStore = useAuthStore()
  const openListStore = useOpenListStore()

  const activeEpisodePlayback = ref<ActiveEpisodePlayback | null>(null)

  function getActiveUser() {
    return authStore.activeAccount || authStore.user
  }

  function resolveFileDir(file: FileItem): string {
    return isSearchMode.value ? dirname(file.path) : currentDir.value
  }

  function collectDirFilenames(dir: string): string[] {
    if (!isSearchMode.value && dir === currentDir.value) {
      return fileList.value.map((f) => f.server_filename)
    }
    return fileList.value
      .filter((f) => f.isdir === 0 && dirname(f.path) === dir)
      .map((f) => f.server_filename)
  }

  /** 是否属于可由 OpenList 接管播放的未加密音视频 */
  function canOpenListTakeoverPlay(file: FileItem): boolean {
    return file.isdir === 0 && !file.is_encrypted && isMediaFile(file.server_filename)
  }

  /** 当前是否处于“开启联动 + 接管模式”且该文件应由 OpenList 接管播放 */
  function isPlaybackTakenOver(file: FileItem): boolean {
    if (!canOpenListTakeoverPlay(file)) return false
    return openListStore.config.enabled && (openListStore.config.takeoverMode || 'off') === 'on'
  }

  function getSubUrlsForFile(dir: string, videoName: string, candidateNames: string[]): string[] {
    const activeUser = getActiveUser()
    const matched = findMatchingSubtitles(videoName, candidateNames)
    const subUrls: string[] = []
    for (const subName of matched) {
      const subRes = getOpenListDirectUrl(activeUser, dir, subName, openListStore.config)
      if (subRes.url) subUrls.push(subRes.url)
    }
    return subUrls
  }

  function launchOpenListMedia(
    dir: string,
    filename: string,
    playMode: 'mpv' | 'browser',
    candidateNames: string[],
    size?: number,
    displayTitle?: string,
  ): boolean {
    const activeUser = getActiveUser()
    const res = getOpenListDirectUrl(activeUser, dir, filename, openListStore.config)
    if (res.error) {
      ElMessage.warning(res.error)
      return false
    }
    if (!res.url) return false

    const title = displayTitle || filename
    if (playMode === 'mpv') {
      const subUrls = getSubUrlsForFile(dir, filename, candidateNames)
      launchMpv(
        res.url,
        size,
        title,
        openListStore.config.desktopScheme,
        subUrls,
        {
          androidPackage: openListStore.config.androidPackage,
          iosScheme: openListStore.config.iosScheme,
        },
      )
    } else {
      openInBrowser(res.url, size, title)
    }
    return true
  }

  function playWithOpenList(file: FileItem, playMode: 'mpv' | 'browser'): boolean {
    const dir = resolveFileDir(file)
    const candidateNames = collectDirFilenames(dir)
    const ok = launchOpenListMedia(dir, file.server_filename, playMode, candidateNames, file.size)
    if (ok && isVideoFile(file.server_filename)) {
      activeEpisodePlayback.value = {
        dir,
        filename: file.server_filename,
        playMode,
        cachedFilenames: candidateNames,
      }
    }
    return ok
  }

  /**
   * 统一处理双击 / 移动端点击 / 右键「播放 / 预览」入口：
   * - 未加密音视频在 OpenList 接管模式（on）下由 OpenList 接管播放；
   * - 观察模式（observe）弹提示后仍走内置播放；
   * - 加密文件、图片/PDF/文本或关闭接管时走 BaiduPCS 内置预览。
   */
  function playOrPreview(file: FileItem, openNativePreview: (target: FileItem) => void) {
    if (!openListStore.config.enabled || !canOpenListTakeoverPlay(file)) {
      openNativePreview(file)
      return
    }

    const mode = openListStore.config.takeoverMode || 'off'
    if (mode === 'off') {
      openNativePreview(file)
      return
    }

    const activeUser = getActiveUser()
    const resolved = resolveAccountMount(
      activeUser || (authStore.activeUid ? { uid: authStore.activeUid } : null),
      openListStore.config,
    )

    if (resolved.error) {
      if (mode === 'observe') {
        ElMessage.info(`这次「播放」无法交由 OpenList（${resolved.error}），将使用内置播放`)
      } else {
        ElMessage.warning(`${resolved.error}，已回退内置播放`)
      }
      openNativePreview(file)
      return
    }

    if (mode === 'observe') {
      ElMessage({
        type: 'warning',
        message: `👀 观察模式：本次播放可交由 OpenList 接管：\n${resolved.label}：播放「${file.server_filename}」\n仍由 BaiduPCS 内置播放；可在顶栏或设置中切换为“接管模式”`,
        duration: 5000,
      })
      openNativePreview(file)
      return
    }

    playWithOpenList(file, 'mpv')
  }

  function copyOpenListLink(file: FileItem) {
    const activeUser = getActiveUser()
    const dir = resolveFileDir(file)
    const res = getOpenListDirectUrl(activeUser, dir, file.server_filename, openListStore.config)
    if (res.error) {
      ElMessage.warning(res.error)
    } else if (res.url) {
      void copyDirectUrl(res.url)
    }
  }

  function handleEpisodeClose() {
    activeEpisodePlayback.value = null
  }

  function handleEpisodeSwitch(dir: -1 | 1) {
    if (!activeEpisodePlayback.value) return
    const currentPb = activeEpisodePlayback.value
    const allNames =
      !isSearchMode.value && currentDir.value === currentPb.dir
        ? fileList.value.map((f) => f.server_filename)
        : currentPb.cachedFilenames

    const neighbor = findNeighborEpisode(allNames, currentPb.filename, dir)
    if (neighbor.error) {
      ElMessage.warning(neighbor.error)
      return
    }

    if (neighbor.name) {
      const targetFile = fileList.value.find((f) => f.server_filename === neighbor.name)
      const label = (neighbor.key ? formatEpisodeLabel(neighbor.key) + '：' : '') + neighbor.name
      if (launchOpenListMedia(currentPb.dir, neighbor.name, currentPb.playMode, allNames, targetFile?.size, label)) {
        activeEpisodePlayback.value.filename = neighbor.name
        ElMessage.success(`已切换至${dir > 0 ? '下一集' : '上一集'}：${label}`)
      }
    }
  }

  function handleEpisodeCopy() {
    if (!activeEpisodePlayback.value) return
    const activeUser = getActiveUser()
    const res = getOpenListDirectUrl(
      activeUser,
      activeEpisodePlayback.value.dir,
      activeEpisodePlayback.value.filename,
      openListStore.config,
    )
    if (res.error) {
      ElMessage.warning(res.error)
    } else if (res.url) {
      void copyDirectUrl(res.url)
    }
  }

  function handleEpisodeReLaunch() {
    if (!activeEpisodePlayback.value) return
    const currentPb = activeEpisodePlayback.value
    const targetFile = fileList.value.find((f) => f.server_filename === currentPb.filename)
    const allNames =
      !isSearchMode.value && currentDir.value === currentPb.dir
        ? fileList.value.map((f) => f.server_filename)
        : currentPb.cachedFilenames
    launchOpenListMedia(
      currentPb.dir,
      currentPb.filename,
      currentPb.playMode,
      allNames,
      targetFile?.size,
      currentPb.filename,
    )
  }

  return {
    activeEpisodePlayback,
    canOpenListTakeoverPlay,
    isPlaybackTakenOver,
    playWithOpenList,
    playOrPreview,
    copyOpenListLink,
    handleEpisodeClose,
    handleEpisodeSwitch,
    handleEpisodeCopy,
    handleEpisodeReLaunch,
  }
}
