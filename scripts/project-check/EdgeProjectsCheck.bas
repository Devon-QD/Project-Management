Attribute VB_Name = "EdgeProjectsCheck"
' EdgeProjects: Microsoft Project desktop check (1.34)
'
' 1. Open an EdgeProjects XML export in Project (File > Open, choose the .xml).
'    Write down any message Project shows while opening it.
' 2. Developer > Visual Basic (Alt+F11), File > Import File..., choose this file.
' 3. Run EdgeProjectsCheck (Alt+F8 in Project, pick EdgeProjectsCheck, Run).
'
' It writes <project name>.project-check.tsv to your Documents folder: what
' Project made of every task after opening and scheduling the file. Send that
' file back; scripts/project-check/compare.mjs compares it with the export.
' Nothing in the project is changed.
Option Explicit

Private Function Clean(ByVal s As String) As String
    s = Replace(s, vbTab, " ")
    s = Replace(s, vbCr, " ")
    s = Replace(s, vbLf, " ")
    Clean = s
End Function

Private Function D(ByVal v As Variant) As String
    If IsDate(v) Then D = Format(v, "yyyy-mm-dd hh:nn") Else D = ""
End Function

Private Function B(ByVal v As Variant) As String
    If v Then B = "1" Else B = "0"
End Function

Private Function SafeName(ByVal s As String) As String
    Dim bad As Variant
    For Each bad In Array("\", "/", ":", "*", "?", """", "<", ">", "|")
        s = Replace(s, bad, "_")
    Next bad
    If LCase(Right(s, 4)) = ".xml" Or LCase(Right(s, 4)) = ".mpp" Then s = Left(s, Len(s) - 4)
    SafeName = s
End Function

Public Sub EdgeProjectsCheck()
    Dim p As Project
    Set p = ActiveProject
    Dim lines As New Collection
    Dim c As Calendar
    Dim t As Task
    Dim crit As Long

    lines.Add Join(Array("#project", Clean(p.Name), "calendar", Clean(p.Calendar.Name), _
        "version", Application.Version, "minutesPerDay", CStr(p.HoursPerDay * 60), _
        "tasks", CStr(p.Tasks.Count)), vbTab)
    For Each c In p.BaseCalendars
        lines.Add "#calendar" & vbTab & Clean(c.Name)
    Next c
    lines.Add Join(Array("UID", "ID", "Name", "OutlineLevel", "Summary", "Milestone", "Manual", "Active", _
        "Start", "Finish", "DurationMinutes", "Calendar", "Predecessors", "ConstraintType", "ConstraintDate", _
        "Deadline", "BaselineStart", "BaselineFinish", "Critical", "TotalSlackMinutes", "PercentComplete", _
        "ResourceNames"), vbTab)
    For Each t In p.Tasks
        If Not t Is Nothing Then
            If t.Critical And Not t.Summary Then crit = crit + 1
            lines.Add Join(Array(CStr(t.UniqueID), CStr(t.ID), Clean(t.Name), CStr(t.OutlineLevel), _
                B(t.Summary), B(t.Milestone), B(t.Manual), B(t.Active), D(t.Start), D(t.Finish), _
                CStr(t.Duration), Clean(t.Calendar), Clean(t.UniqueIDPredecessors), CStr(t.ConstraintType), _
                D(t.ConstraintDate), D(t.Deadline), D(t.BaselineStart), D(t.BaselineFinish), B(t.Critical), _
                CStr(t.TotalSlack), CStr(t.PercentComplete), Clean(t.ResourceNames)), vbTab)
        End If
    Next t

    ' UTF-8, so names keep their accents and dashes.
    Dim path As String
    path = Environ("USERPROFILE") & "\Documents\" & SafeName(p.Name) & ".project-check.tsv"
    Dim st As Object
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    Dim line As Variant
    For Each line In lines
        st.WriteText line & vbCrLf
    Next line
    st.SaveToFile path, 2
    st.Close

    MsgBox "Wrote " & path & vbCrLf & vbCrLf & (lines.Count - 2 - p.BaseCalendars.Count) & _
        " tasks, " & crit & " of them critical.", vbInformation, "EdgeProjects check"
End Sub
