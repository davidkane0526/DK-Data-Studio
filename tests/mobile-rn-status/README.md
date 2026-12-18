# Native bottom bar gesture acceptance

Run in an isolated checkout with the Android package's dependencies installed. The
ordinary Node suite tests native model policy in `tests/test-mobile-status-direct-edit.js`.
This optional suite mounts the actual status bar with the official React Native
Jest renderer. It drives the Android Pressability timer and PanResponder
touch-history path, not direct calls to an editor's long-press/drag callbacks.
The Core host transport is a state-publishing substitute. This is not a physical APK test.

```sh
cd mobile
npm install --no-save --package-lock=false --ignore-scripts @react-native/jest-preset@0.86.2 @react-native/babel-preset@0.86.2 jest@29 babel-jest@29 react-test-renderer@19.2.3
cd ..
mobile/node_modules/.bin/jest --config tests/mobile-rn-status/jest.config.cjs --runInBand
```

Do not include `mobile/node_modules` in clean project archives/regression checkouts.
