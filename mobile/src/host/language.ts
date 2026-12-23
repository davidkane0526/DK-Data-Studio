// The Android shell in the language of the page: its own text, and the labels the page sends.
import React from 'react';
import * as RN from 'react-native';

const translator = require('./languageTranslate').create();
const jsxRuntime = require('react/jsx-runtime');
let english = false;
let version = 0;
const listeners = new Set<() => void>();

export function applyLanguage(row: any) {
  english = row?.language === 'en';
  if (english) translator.build(Array.isArray(row.tables) ? row.tables : []);
  version += 1;
  listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const tr = (value: any) => (english && typeof value === 'string' && translator.has(value) ? translator.translate(value) : value);

function trChildren(children: any): any {
  if (!Array.isArray(children)) return tr(children);
  if (children.every(child => child === null || child === undefined || typeof child === 'boolean' || typeof child === 'string' || typeof child === 'number')) {
    return tr(children.filter(child => typeof child === 'string' || typeof child === 'number').join(''));
  }
  return children.map(tr);
}
const { jsx, jsxs } = jsxRuntime;
const PlainText: any = RN.Text;
function LanguageText(props: any) {
  React.useSyncExternalStore(subscribe, () => version);
  return jsx(PlainText, english ? { ...props, children: trChildren(props.children) } : props);
}
const NAMES = ['accessibilityLabel', 'accessibilityHint', 'placeholder'];
const translated = (props: any) => {
  let out = props;
  if (english && props) for (const name of NAMES) {
    const next = tr(props[name]);
    if (next !== props[name]) out = { ...out, [name]: next };
  }
  return out;
};
const wrap = (make: any) => (type: any, props: any, key: any) => make(type === PlainText ? LanguageText : type, translated(props), key);
jsxRuntime.jsx = wrap(jsx);
jsxRuntime.jsxs = wrap(jsxs);

const alert = RN.Alert.alert.bind(RN.Alert);
(RN.Alert as any).alert = (title: string, message?: string, buttons?: any[], options?: any) =>
  alert(tr(title), tr(message), buttons?.map(button => ({ ...button, text: tr(button.text) })), options);
