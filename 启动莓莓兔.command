#!/bin/zsh
set -u
cd "${0:A:h}" || exit 1
export PYTHONPATH="$PWD/.deps"
echo "正在打开莓莓兔经营工作台…"
/usr/bin/python3 launcher.py
result=$?
if (( result != 0 )); then
  echo "启动未完成。请保留上方错误信息。"
  read -r "?按回车键关闭窗口…"
fi
exit "$result"
