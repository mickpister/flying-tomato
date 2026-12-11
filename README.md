# Flying Tomato

Phone app. Version 0.01. One install: chat, calls, wallet, and control of a container you run yourself.

```
src/                 application
public/              icons and cover
scripts/             Android web build
android/             Gradle project
```

The web bundle is built from `android/web` with `scripts/android.vite.config.ts`. The container is a separate repository, `flying-tomato-node`.
