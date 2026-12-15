Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
strDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strDir

' Startet Kryptotracker lautlos im Hintergrund (System-Tray + LAN-Server)
If fso.FileExists(strDir & "\Kryptotracker.exe") Then
    WshShell.Run """" & strDir & "\Kryptotracker.exe"" --headless", 0, False
ElseIf fso.FileExists(strDir & "\dist_windows\Kryptotracker\Kryptotracker.exe") Then
    WshShell.Run """" & strDir & "\dist_windows\Kryptotracker\Kryptotracker.exe"" --headless", 0, False
ElseIf fso.FileExists(strDir & "\.venv\Scripts\pythonw.exe") Then
    WshShell.Run """" & strDir & "\.venv\Scripts\pythonw.exe"" main.py --headless", 0, False
End If
