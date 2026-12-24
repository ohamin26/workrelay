#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/file.h>
#include <unistd.h>

/* Independent flock client for testing runtime exclusion on the same inode. */
int main(int argc, char **argv)
{
    if (argc < 2 || argc > 3) return 64;

    const int fd = open(argv[1], O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0600);
    if (fd < 0) {
        perror("open");
        return 1;
    }

    int result = 0;
    if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        result = errno == EWOULDBLOCK || errno == EAGAIN ? 75 : 1;
    } else {
        puts("locked");
        fflush(stdout);
        if (argc == 3) {
            while (getchar() != EOF) {}
        }
    }
    close(fd);
    return result;
}
