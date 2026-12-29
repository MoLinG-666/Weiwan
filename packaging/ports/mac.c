extern int _NSGetExecutablePath(char *, unsigned *);
extern int execv(const char *, char *const *);
extern char *strrchr(const char *, int);
extern char *strcpy(char *, const char *);
extern char *strcat(char *, const char *);
extern int unsetenv(const char *);
int main(void) {
    char root[4096], node[4200], entry[4200];
    unsigned size = sizeof root;
    if (_NSGetExecutablePath(root, &size)) return 1;
    char *last = strrchr(root, '/');
    if (!last) return 1;
    *last = 0;
    strcat(strcpy(node, root), "/node");
    strcat(strcpy(entry, root), "/../Resources/desktop.cjs");
    unsetenv("NODE_OPTIONS");
    unsetenv("NODE_PATH");
    char *args[] = {node, entry, 0};
    return execv(node, args);
}
