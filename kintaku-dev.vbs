Set ws = CreateObject("WScript.Shell")
ws.Run "cmd /c ""cd /d D:\kintaku && npm run tauri dev""", 0, False
ws.Popup "Kintaku se est" & Chr(225) & " iniciando..." & Chr(13) & Chr(10) & "La ventana aparecer" & Chr(225) & " en unos segundos.", 7, "Kintaku", 64
