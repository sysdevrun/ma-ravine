#!/usr/bin/env bash
# gpkg.sh <BD TOPO .gpkg> <out folder>: the layers of BD TOPO read by dem.sh, flow.py and check.py, with the file and field
# names of its SHP edition, for a territory whose watercourses have no name (`places` in site.json, Saint-Barthélemy).
# LIEUX.shp adds what the path is told with: districts, islets, coves and ponds, as points or surfaces.
set -euo pipefail
in="$1"; out="$2"
rm -rf "$out"; mkdir -p "$out/ADMINISTRATIF" "$out/HYDROGRAPHIE" "$out/LIEUX"
layer() { ogr2ogr -q -dim XY -lco ENCODING=UTF-8 "$out/$1.shp" "$in" -dialect sqlite -sql "$2" 2> >(grep -v 'Field format' >&2); }
layer ADMINISTRATIF/COMMUNE "SELECT geometrie, nom_officiel AS NOM FROM collectivite_territoriale"
layer HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE "SELECT geometrie, nature AS NATURE, cpx_toponyme_de_cours_d_eau AS NOM_C_EAU FROM troncon_hydrographique WHERE nature = 'Ecoulement naturel'"
layer HYDROGRAPHIE/SURFACE_HYDROGRAPHIQUE "SELECT geometrie, nature AS NATURE FROM surface_hydrographique"
# Importance 3 and above: the districts, without the hamlets and housing estates. The town is placed at its harbour:
# its surface also covers the districts around.
layer LIEUX/QUARTIER "SELECT ST_Centroid(geometrie) AS geometrie, toponyme AS NOM FROM zone_d_habitation
  WHERE nature = 'Lieu-dit habité' AND CAST(importance AS INTEGER) IN (2, 3)
  UNION ALL SELECT ST_Centroid(geometrie), replace(toponyme, 'Rade de ', '') FROM equipement_de_transport WHERE toponyme LIKE 'Rade de %'"
layer LIEUX/ILE "SELECT geometrie, toponyme AS NOM FROM detail_orographique WHERE nature = 'Ile'"
layer LIEUX/ANSE "SELECT geometrie, toponyme AS NOM FROM detail_hydrographique WHERE nature IN ('Baie', 'Espace maritime')
  UNION ALL SELECT ST_Centroid(geometrie), toponyme FROM equipement_de_transport WHERE toponyme LIKE 'Rade de %'"
layer LIEUX/ETANG "SELECT ST_Multi(geometrie) AS geometrie, toponyme AS NOM FROM plan_d_eau WHERE toponyme IS NOT NULL
  UNION ALL SELECT ST_Multi(ST_Buffer(geometrie, 10)), toponyme FROM detail_hydrographique WHERE nature = 'Marais' AND toponyme IS NOT NULL
  UNION ALL SELECT ST_Multi(geometrie), toponyme FROM parc_ou_reserve WHERE toponyme LIKE 'Étang %'"
