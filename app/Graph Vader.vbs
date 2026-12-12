' Graph Vader launcher: starts the local app server if needed, then opens an Edge app window.
Option Explicit
Const URL = "http://127.0.0.1:4319/"
Dim sh, fso, dir, i, edge
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

Function IsUp()
  Dim x
  On Error Resume Next
  Set x = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  x.setTimeouts 500, 500, 500, 500
  x.open "GET", URL & "api/ping", False
  x.send
  IsUp = (Err.Number = 0) And (x.status = 200)
  On Error GoTo 0
End Function

' Edge can keep a hidden "Graph Vader" window after you close it, so AppActivate would "succeed" on an invisible
' window and nothing would open. Always open a window; Edge reuses its running process, so this stays fast.
If Not IsUp() Then
  sh.CurrentDirectory = dir
  sh.Run """C:\Program Files\nodejs\node.exe"" """ & dir & "\server.js"" --port=4319 --idle-exit=120", 0, False
  For i = 1 To 80
    WScript.Sleep 150
    If IsUp() Then Exit For
  Next
End If

On Error Resume Next
edge = sh.RegRead("HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe\")
On Error GoTo 0
If edge = "" Then edge = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe"
sh.Run """" & edge & """ --app=" & URL & " --window-size=1440,900", 1, False
