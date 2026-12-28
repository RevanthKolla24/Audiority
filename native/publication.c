/* SPDX-FileCopyrightText: 2026 Revanth Kolla
   SPDX-License-Identifier: LicenseRef-Audiority-1.0 */
/* Same-volume, no-replace publication. No shell, copying, or replacement fallback. */
#include <stdio.h>
#include <errno.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include <wchar.h>
#define TARGET "win"
#define ARCH "x64"
static int failure(DWORD error) {
  const char *code = "EIO";
  if (error == ERROR_ALREADY_EXISTS || error == ERROR_FILE_EXISTS) code = "EEXIST";
  else if (error == ERROR_NOT_SAME_DEVICE) code = "EXDEV";
  else if (error == ERROR_ACCESS_DENIED) code = "EACCES";
  else if (error == ERROR_SHARING_VIOLATION) code = "EBUSY";
  else if (error == ERROR_DISK_FULL || error == ERROR_HANDLE_DISK_FULL) code = "ENOSPC";
  else if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) code = "ENOENT";
  else if (error == ERROR_NOT_SUPPORTED || error == ERROR_INVALID_FUNCTION) code = "ENOTSUP";
  fprintf(stderr, "{\"code\":\"%s\",\"nativeCode\":%lu}\n", code, (unsigned long)error);
  return 1;
}
static int file_id(HANDLE file, unsigned long long *id) {
  BY_HANDLE_FILE_INFORMATION info;
  if (file == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(file, &info)) return 0;
  *id = ((unsigned long long)info.nFileIndexHigh << 32) | info.nFileIndexLow; return 1;
}
static HANDLE open_attributes(const wchar_t *file) {
  return CreateFileW(file, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
    NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
}
int wmain(int argc, wchar_t **argv) {
  if (argc == 2 && wcscmp(argv[1], L"--version") == 0) {
    puts("{\"protocol\":1,\"target\":\"" TARGET "\",\"arch\":\"" ARCH "\"}"); return 0;
  }
  if (argc != 4 || wcscmp(argv[1], L"rename-exclusive") != 0) return failure(ERROR_INVALID_PARAMETER);
  /* exFAT and FAT derive a file's ID from its directory entry, so a rename can
   * change it. One handle held across the move proves which file moved. */
  HANDLE moved = open_attributes(argv[2]), named;
  unsigned long long from = 0, to = 0, destination = 0;
  int known = file_id(moved, &from);
  if (!MoveFileExW(argv[2], argv[3], 0)) return failure(GetLastError());
  if (known) {
    named = open_attributes(argv[3]);
    known = file_id(moved, &to) && file_id(named, &destination) && to == destination;
    if (named != INVALID_HANDLE_VALUE) CloseHandle(named);
  }
  if (moved != INVALID_HANDLE_VALUE) CloseHandle(moved);
  if (known) printf("{\"ok\":true,\"from\":\"%llu\",\"to\":\"%llu\"}\n", from, to);
  else puts("{\"ok\":true}");
  return 0;
}
#else
#include <sys/stdio.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#define TARGET "mac"
#define ARCH "arm64"
static int failure(int error) {
  const char *code = "EIO";
  if (error == EEXIST || error == ENOTEMPTY) code = "EEXIST";
  else if (error == EXDEV) code = "EXDEV";
  else if (error == EACCES || error == EPERM) code = "EACCES";
  else if (error == ENOSPC) code = "ENOSPC";
  else if (error == ENOENT) code = "ENOENT";
  else if (error == ENOTSUP || error == EINVAL || error == ENOSYS) code = "ENOTSUP";
  fprintf(stderr, "{\"code\":\"%s\",\"nativeCode\":%d}\n", code, error); return 1;
}
static int same_file(const struct stat *a, const struct stat *b) {
  return S_ISREG(b->st_mode) && a->st_dev == b->st_dev && a->st_ino == b->st_ino && a->st_size == b->st_size;
}
/* exFAT and some network drives lack RENAME_EXCL. Claim the name exclusively,
 * then replace only our own one-byte placeholder. An existing file always wins. */
static int rename_over_placeholder(const char *from, const char *to) {
  struct stat ours, now;
  int fd = open(to, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600), error;
  if (fd < 0) return errno;
  if (write(fd, "", 1) != 1 || fstat(fd, &ours) != 0) {
    error = errno ? errno : EIO; close(fd); unlink(to); return error;
  }
  if (close(fd) != 0) return errno;
  if (lstat(to, &now) != 0) return errno;
  if (!same_file(&ours, &now)) return EEXIST;
  if (rename(from, to) == 0) return 0;
  error = errno;
  if (lstat(to, &now) == 0 && same_file(&ours, &now)) unlink(to);
  return error;
}
int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "--version") == 0) {
    puts("{\"protocol\":1,\"target\":\"" TARGET "\",\"arch\":\"" ARCH "\"}"); return 0;
  }
  if (argc != 4 || strcmp(argv[1], "rename-exclusive") != 0) return failure(EINVAL);
  if (renamex_np(argv[2], argv[3], RENAME_EXCL) != 0) {
    int error = errno;
    if (error == ENOTSUP) error = rename_over_placeholder(argv[2], argv[3]);
    if (error != 0) return failure(error);
  }
  puts("{\"ok\":true}"); return 0;
}
#endif
