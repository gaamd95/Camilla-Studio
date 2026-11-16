' Camilla Studio - avvio nascosto (nessuna finestra nella barra delle applicazioni).
'
' Avvia "node server/index.ts" senza finestra, aspetta che il server risponda su
' /api/health e poi apre il browser. Se Studio e' gia' acceso apre solo il browser.
' I messaggi del server finiscono in data\studio.log (visibile dalla vista "Sistema").
' Per spegnerlo: vista "Sistema" > "Spegni Studio".
'
' Opzioni:
'   /nobrowser   non apre il browser (usata dall'avvio automatico con Windows)
'   /quiet       come /nobrowser, e in caso di errore non mostra finestre di messaggio
'
' Per vedere i messaggi a schermo usa invece start-studio.bat.
Option Explicit

Const HIDDEN = 0
Const MAX_LOG_BYTES = 1048576
Const WAIT_SECONDS = 40

Dim shell, fso, root, arg, openBrowser, quiet, port, bindHost, url, i, started
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)

openBrowser = True
quiet = False
For Each arg In WScript.Arguments
  Select Case NormalizeOption(arg)
    Case "nobrowser"
      openBrowser = False
    Case "quiet"
      openBrowser = False
      quiet = True
  End Select
Next

port = ReadPort()
' Con bind_address specifico (non 0.0.0.0) il server non ascolta su localhost: si usa quell'indirizzo.
bindHost = ReadBindHost()
url = "http://" & bindHost & ":" & port

If Not Healthy() Then
  If shell.Run("cmd /c where node >nul 2>nul", HIDDEN, True) <> 0 Then
    Fail T("Node.js non trovato. Installalo da https://nodejs.org e riprova.", "Node.js not found. Install it from https://nodejs.org and try again.")
  End If
  If Not fso.FolderExists(root & "\node_modules") Or Not fso.FileExists(root & "\dist\index.html") Then
    Fail T("Camilla Studio non e' ancora installato in questa cartella." & vbCrLf & _
           "Avvia una volta start-studio.bat: scarica le dipendenze e compila l'interfaccia.", _
           "Camilla Studio is not installed in this folder yet." & vbCrLf & _
           "Run start-studio.bat once: it downloads the dependencies and builds the interface.")
  End If

  If Not fso.FolderExists(root & "\data") Then fso.CreateFolder root & "\data"
  RotateLog root & "\data\studio.log"

  shell.CurrentDirectory = root
  shell.Run "cmd /c node server/index.ts >> data\studio.log 2>&1", HIDDEN, False

  started = False
  For i = 1 To WAIT_SECONDS * 2
    WScript.Sleep 500
    If Healthy() Then
      started = True
      Exit For
    End If
  Next
  If Not started Then
    Fail T("Camilla Studio non e' partito entro " & WAIT_SECONDS & " secondi." & vbCrLf & _
           "Guarda data\studio.log, oppure avvia start-studio.bat per leggere l'errore.", _
           "Camilla Studio did not start within " & WAIT_SECONDS & " seconds." & vbCrLf & _
           "Check data\studio.log, or run start-studio.bat to read the error.")
  End If
End If

' Icona nell'area di notifica (vicino all'orologio), senza finestre
If fso.FileExists(root & "\scripts\tray.ps1") Then
  shell.Run "powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & root & "\scripts\tray.ps1"" -Port " & port & " -BindHost " & bindHost, HIDDEN, False
End If

If openBrowser Then shell.Run url

' ---------------------------------------------------------------------------

' Lingua: italiano se le impostazioni internazionali di Windows sono italiane (1040, 2064), inglese altrimenti.
Function T(it, en)
  Dim lcid
  lcid = GetLocale()
  If lcid = 1040 Or lcid = 2064 Then T = it Else T = en
End Function

' "/quiet", "-quiet" e "--quiet" sono equivalenti.
Function NormalizeOption(text)
  Dim value
  value = LCase(Trim(text))
  Do While Left(value, 1) = "/" Or Left(value, 1) = "-"
    value = Mid(value, 2)
  Loop
  NormalizeOption = value
End Function

Sub Fail(message)
  If Not quiet Then MsgBox message, vbExclamation, "Camilla Studio"
  WScript.Quit 1
End Sub

' Porta del server: "port:" in studio.yml, altrimenti in studio.example.yml, altrimenti 5010.
Function ReadPort()
  Dim names, name, file, text, re, matches
  ReadPort = "5010"
  names = Array("studio.yml", "studio.example.yml")
  Set re = New RegExp
  re.Pattern = "^port\s*:\s*(\d+)"
  re.Multiline = True
  For Each name In names
    If fso.FileExists(root & "\" & name) Then
      Set file = fso.OpenTextFile(root & "\" & name, 1)
      text = ""
      If Not file.AtEndOfStream Then text = file.ReadAll
      file.Close
      Set matches = re.Execute(text)
      If matches.Count > 0 Then ReadPort = matches(0).SubMatches(0)
      Exit Function
    End If
  Next
End Function

' Indirizzo da contattare: "bind_address:" di studio.yml (studio.example.yml) se non e' 0.0.0.0, altrimenti 127.0.0.1.
Function ReadBindHost()
  Dim names, name, file, text, re, matches, value
  ReadBindHost = "127.0.0.1"
  names = Array("studio.yml", "studio.example.yml")
  Set re = New RegExp
  re.Pattern = "^bind_address\s*:\s*[""']?([^""'\s#]+)"
  re.Multiline = True
  For Each name In names
    If fso.FileExists(root & "\" & name) Then
      Set file = fso.OpenTextFile(root & "\" & name, 1)
      text = ""
      If Not file.AtEndOfStream Then text = file.ReadAll
      file.Close
      Set matches = re.Execute(text)
      If matches.Count > 0 Then
        value = matches(0).SubMatches(0)
        If value <> "0.0.0.0" And value <> "::" Then ReadBindHost = value
      End If
      Exit Function
    End If
  Next
End Function

' True se sulla porta risponde gia' Camilla Studio.
Function Healthy()
  Dim http
  Healthy = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 500, 500, 1500, 1500
  http.open "GET", "http://" & bindHost & ":" & port & "/api/health", False
  http.send
  If Err.Number = 0 Then
    If http.status = 200 And InStr(http.responseText, "camilla-studio") > 0 Then Healthy = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

' Tiene un solo file vecchio: studio.log -> studio.log.1 quando supera 1 MB.
Sub RotateLog(path)
  On Error Resume Next
  If fso.FileExists(path) Then
    If fso.GetFile(path).Size > MAX_LOG_BYTES Then
      If fso.FileExists(path & ".1") Then fso.DeleteFile path & ".1", True
      fso.MoveFile path, path & ".1"
    End If
  End If
  Err.Clear
  On Error GoTo 0
End Sub
