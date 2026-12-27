SELECT
    (SELECT COUNT(*) FROM dbo.Users) AS UsersCnt,
    (SELECT COUNT(*) FROM dbo.Diagrams) AS DiagramsCnt,
    (SELECT COUNT(*) FROM dbo.DiagramNodes) AS NodesCnt,
    (SELECT COUNT(*) FROM dbo.DiagramEdges) AS EdgesCnt,
    (SELECT COUNT(*) FROM dbo.DiagramPermissions) AS PermsCnt;