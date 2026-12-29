package app.weiwan.reader;

import android.app.Application;
import android.content.res.AssetFileDescriptor;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.zip.GZIPInputStream;

/**
 * One engine per application process. Opening the file picker or rotating the
 * screen must not spawn a second author or reset the active generation.
 */
public final class BookApplication extends Application {
    volatile String launchUrl;
    volatile String error;
    private volatile boolean stopped;
    private static native int runEngine(String entry, String home);

    @Override
    public void onCreate() {
        super.onCreate();
        new Thread(this::bootstrap, "weiwan-boot").start();
    }
    // Store compressed font bytes outside the JS heap. Android may evict the
    // code cache, so always check the installed asset and publish atomically.
    private void prepareFonts() throws Exception {
        File dest = new File(getCodeCacheDir(), "fonts.bin");
        File tmp = new File(getCodeCacheDir(), "fonts.tmp");
        try (AssetFileDescriptor data = getAssets().openFd("fonts.bin")) {
            long updated = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            if (dest.isFile() && dest.length() == data.getLength() && dest.lastModified() >= updated)
                return;
            try (InputStream in = data.createInputStream();
                 FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buffer = new byte[65536];
                int n;
                while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                out.getFD().sync();
            }
            if (tmp.length() != data.getLength()) throw new java.io.IOException("Incomplete fonts");
            Files.move(tmp.toPath(), dest.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }
    private void bootstrap() {
        try {
            File home = getFilesDir();
            File ready = new File(home, "window.txt");
            Files.deleteIfExists(ready.toPath());
            prepareFonts();
            File script = new File(getCodeCacheDir(), "reader.cjs");
            File temp = new File(getCodeCacheDir(), "reader.tmp");
            try (InputStream in = new GZIPInputStream(getAssets().open("reader.cjs.gz"));
                 FileOutputStream out = new FileOutputStream(temp)) {
                byte[] buffer = new byte[65536];
                int n;
                while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                out.getFD().sync();
            }
            Files.move(temp.toPath(), script.toPath(), StandardCopyOption.REPLACE_EXISTING);
            System.loadLibrary("c++_shared");
            System.loadLibrary("node");
            System.loadLibrary("reader");
            new Thread(null, () -> {
                try {
                    runEngine(script.getAbsolutePath(), home.getAbsolutePath());
                } finally {
                    stopped = true;
                }
            }, "weiwan-sqlite", 8L * 1024 * 1024).start();
            for (int i = 0; i < 1200; i++) {
                if (ready.isFile()) {
                    String address = new String(Files.readAllBytes(ready.toPath()), StandardCharsets.UTF_8);
                    Files.deleteIfExists(ready.toPath());
                    if (!address.matches("http://127[.]0[.]0[.]1:[0-9]{1,5}/#open=[a-f0-9]{64}")) {
                        error = "本机书架未能启动。请检查可用空间，退出应用后重试。";
                        return;
                    }
                    launchUrl = address;
                    return;
                }
                if (stopped)
                    break;
                Thread.sleep(100);
            }
            error = "启动书架超时。请关闭应用后重试。";
        } catch (Exception | LinkageError e) {
            error = "无法打开本机书架。请检查系统版本与可用空间。\n" + e.getClass().getSimpleName();
        }
    }
}
