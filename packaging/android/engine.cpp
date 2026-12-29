#include <jni.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace node {
int Start(int argc, char* argv[]);
}

extern "C" JNIEXPORT jint JNICALL Java_app_weiwan_reader_BookApplication_runEngine(JNIEnv* env, jclass,
                                                                                   jstring js, jstring home) {
    const char* file = env->GetStringUTFChars(js, nullptr);
    const char* dir = env->GetStringUTFChars(home, nullptr);
    std::vector<std::string> params = {"node", "--no-warnings", file, dir};
    setenv("HOME", dir, 1);
    setenv("TMPDIR", dir, 1);
    env->ReleaseStringUTFChars(js, file);
    env->ReleaseStringUTFChars(home, dir);
    // libuv expects contiguous, mutable argv storage for the life of the runtime.
    size_t bytes = 0;
    for (const auto& s : params) bytes += s.size() + 1;
    std::vector<char> storage(bytes);
    std::vector<char*> args;
    char* next = storage.data();
    for (const auto& s : params) {
        args.push_back(next);
        memcpy(next, s.c_str(), s.size() + 1);
        next += s.size() + 1;
    }
    args.push_back(nullptr);
    return node::Start(static_cast<int>(params.size()), args.data());
}
