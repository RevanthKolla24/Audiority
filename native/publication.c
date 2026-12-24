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
int wmain(int argc, wchar_t **argv) {
  if (argc == 2 && wcscmp(argv[1], L"--version") == 0) {
    puts("{\"protocol\":1,\"target\":\"" TARGET "\",\"arch\":\"" ARCH "\"}"); return 0;
  }
  if (argc != 4 || wcscmp(argv[1], L"rename-exclusive") != 0) return failure(ERROR_INVALID_PARAMETER);
  if (!MoveFileExW(argv[2], argv[3], 0)) return failure(GetLastError());
  puts("{\"ok\":true}"); return 0;
}
#else
#include <sys/stdio.h>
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
int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "--version") == 0) {
    puts("{\"protocol\":1,\"target\":\"" TARGET "\",\"arch\":\"" ARCH "\"}"); return 0;
  }
  if (argc != 4 || strcmp(argv[1], "rename-exclusive") != 0) return failure(EINVAL);
  if (renamex_np(argv[2], argv[3], RENAME_EXCL) != 0) return failure(errno);
  puts("{\"ok\":true}"); return 0;
}
#endif
