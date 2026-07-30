// DICOM 标签解析：把序列所有实例的标签读成结构化表格，供 UI 查阅 / 导出。
//
// dicom-parser 本身不附带关键字字典，这里内置一份常用标签字典（tag → keyword/VR）。
// 未收录的标签仍会完整显示「组,元素」编码与值，不影响查阅。
//
// 取值注意：数值型 VR（US/SS/UL/SL/FL/FD/AT）必须用对应的 typed reader，
// 否则 dicom-parser 的 .string() 会返回空串（已实测：0028,0010 Rows 用 .string 为空）。

import dicomParser from 'dicom-parser';

export interface DicomTagRow {
  tag: string; // "0020,0032"
  vr: string; // "DS"
  keyword: string; // "ImagePositionPatient" 或 ""
  value: string; // 显示 / 导出用的值
}

export type DicomSummaryRow = DicomTagRow & {
  varies: boolean; // 跨实例值是否不同
  distinctCount: number; // 不同值个数（封顶统计）
};

export interface DicomInstanceTags {
  index: number;
  label: string; // "实例号 / 文件名"
  rows: DicomTagRow[];
}

export interface DicomTagsResult {
  isDicom: true;
  instanceCount: number;
  // 汇总：按 tag 去重，value 取首个实例的值；varies 表示各实例值不同
  summary: DicomSummaryRow[];
  instances: DicomInstanceTags[];
}

// ---- 常用 DICOM 标签字典（tag → [keyword, VR]）----
// 仅收录真实存在的常用标签；未收录的标签仍按「组,元素」编码显示。
const DICT: Record<string, [string, string]> = {
  // File Meta (0002)
  '0002,0001': ['FileMetaInformationVersion', 'OB'],
  '0002,0002': ['MediaStorageSOPClassUID', 'UI'],
  '0002,0003': ['MediaStorageSOPInstanceUID', 'UI'],
  '0002,0010': ['TransferSyntaxUID', 'UI'],
  '0002,0012': ['ImplementationClassUID', 'UI'],
  '0002,0013': ['ImplementationVersionName', 'SH'],
  '0002,0016': ['SourceApplicationEntityTitle', 'AE'],
  '0002,0017': ['SendingApplicationEntityTitle', 'AE'],
  '0002,0018': ['ReceivingApplicationEntityTitle', 'AE'],
  // Identification (0008)
  '0008,0001': ['LengthToEnd', 'UL'],
  '0008,0005': ['SpecificCharacterSet', 'CS'],
  '0008,0008': ['ImageType', 'CS'],
  '0008,0012': ['InstanceCreationDate', 'DA'],
  '0008,0013': ['InstanceCreationTime', 'TM'],
  '0008,0016': ['SOPClassUID', 'UI'],
  '0008,0018': ['SOPInstanceUID', 'UI'],
  '0008,0020': ['StudyDate', 'DA'],
  '0008,0021': ['SeriesDate', 'DA'],
  '0008,0022': ['AcquisitionDate', 'DA'],
  '0008,0023': ['ContentDate', 'DA'],
  '0008,0024': ['OverlayDate', 'DA'],
  '0008,0025': ['CurveDate', 'DA'],
  '0008,0030': ['StudyTime', 'TM'],
  '0008,0031': ['SeriesTime', 'TM'],
  '0008,0032': ['AcquisitionTime', 'TM'],
  '0008,0033': ['ContentTime', 'TM'],
  '0008,0034': ['OverlayTime', 'TM'],
  '0008,0035': ['CurveTime', 'TM'],
  '0008,0050': ['AccessionNumber', 'SH'],
  '0008,0060': ['Modality', 'CS'],
  '0008,0070': ['Manufacturer', 'LO'],
  '0008,0080': ['InstitutionName', 'LO'],
  '0008,0081': ['InstitutionAddress', 'ST'],
  '0008,0090': ['ReferringPhysicianName', 'PN'],
  '0008,0092': ['ReferringPhysicianTelephoneNumbers', 'SH'],
  '0008,0100': ['CodeValue', 'SH'],
  '0008,0102': ['CodingSchemeDesignator', 'SH'],
  '0008,0104': ['CodeMeaning', 'LO'],
  '0008,0110': ['CodingSchemeIdentificationSequence', 'SQ'],
  '0008,0120': ['TimezoneOffsetFromUTC', 'SH'],
  '0008,1010': ['StationName', 'SH'],
  '0008,1030': ['StudyDescription', 'LO'],
  '0008,103E': ['SeriesDescription', 'LO'],
  '0008,1040': ['InstitutionalDepartmentName', 'LO'],
  '0008,1048': ['PhysiciansOfRecordIdentificationSequence', 'SQ'],
  '0008,1050': ['PerformingPhysicianName', 'PN'],
  '0008,1060': ['NameOfPhysiciansReadingStudy', 'PN'],
  '0008,1070': ['OperatorsName', 'PN'],
  '0008,1080': ['AdmittingDiagnosesDescription', 'LO'],
  '0008,1090': ['ManufacturerModelName', 'LO'],
  '0008,1110': ['ReferencedStudySequence', 'SQ'],
  '0008,1111': ['ReferencedPerformedProcedureStepSequence', 'SQ'],
  '0008,1120': ['ReferencedPatientSequence', 'SQ'],
  '0008,1150': ['ReferencedImageSequence', 'SQ'],
  '0008,1190': ['ReferencedGeneralSOPClassUID', 'UI'],
  '0008,1199': ['ReferencedImageEvidenceSequence', 'SQ'],
  '0008,1250': ['CurveLabel', 'SH'],
  '0008,2111': ['DerivationDescription', 'ST'],
  '0008,2218': ['AnatomicRegionSequence', 'SQ'],
  '0008,2228': ['PrimaryAnatomicStructureSequence', 'SQ'],
  // Patient (0010)
  '0010,0010': ['PatientName', 'PN'],
  '0010,0020': ['PatientID', 'LO'],
  '0010,0030': ['PatientBirthDate', 'DA'],
  '0010,0032': ['PatientBirthTime', 'TM'],
  '0010,0040': ['PatientSex', 'CS'],
  '0010,1000': ['OtherPatientIDs', 'LO'],
  '0010,1001': ['OtherPatientNames', 'PN'],
  '0010,1010': ['PatientAge', 'AS'],
  '0010,1020': ['PatientSize', 'DS'],
  '0010,1030': ['PatientWeight', 'DS'],
  '0010,1040': ['PatientAddress', 'LO'],
  '0010,1080': ['MilitaryRank', 'LO'],
  '0010,2000': ['MedicalRecordLocator', 'LO'],
  '0010,2110': ['EthnicGroup', 'LO'],
  '0010,2150': ['Occupation', 'LO'],
  '0010,21A0': ['SmokingStatus', 'CS'],
  '0010,21B0': ['AdditionalPatientHistory', 'LT'],
  '0010,4000': ['PatientComments', 'LT'],
  // Study / Series / Acquisition (0020 / 0018)
  '0018,0005': ['ScanningSequence', 'CS'],
  '0018,0006': ['SequenceVariant', 'CS'],
  '0018,0007': ['MRAcquisitionType', 'CS'],
  '0018,0008': ['SpatialResolution', 'DS'],
  '0018,0010': ['ContrastBolusAgent', 'SH'],
  '0018,0012': ['ContrastBolusAgentSequence', 'SQ'],
  '0018,0015': ['BodyPartExamined', 'CS'],
  '0018,0020': ['ScanOptions', 'CS'],
  '0018,0021': ['ScanOptions', 'CS'],
  '0018,0022': ['ScanOptions', 'CS'],
  '0018,0023': ['MRAcquisitionType', 'CS'],
  '0018,0024': ['SequenceVariant', 'CS'],
  '0018,0025': ['ScanOptions', 'CS'],
  '0018,0050': ['SliceThickness', 'DS'],
  '0018,0051': ['SliceLocation', 'DS'],
  '0018,0080': ['RepetitionTime', 'DS'],
  '0018,0081': ['EchoTime', 'DS'],
  '0018,0082': ['InversionTime', 'DS'],
  '0018,0083': ['NumberOfAverages', 'IS'],
  '0018,0084': ['ImagingFrequency', 'DS'],
  '0018,0085': ['ImagedNucleus', 'SH'],
  '0018,0086': ['EchoNumbers', 'IS'],
  '0018,0087': ['MagneticFieldStrength', 'DS'],
  '0018,0088': ['SpacingBetweenSlices', 'DS'],
  '0018,0089': ['NumberOfPhaseEncodingSteps', 'IS'],
  '0018,0090': ['DataCollectionDiameter', 'DS'],
  '0018,0091': ['EchoTrainLength', 'IS'],
  '0018,0093': ['PercentSampling', 'DS'],
  '0018,0094': ['PercentPhaseFieldOfView', 'DS'],
  '0018,0095': ['PixelBandwidth', 'DS'],
  '0018,1000': ['DeviceSerialNumber', 'LO'],
  '0018,1020': ['SoftwareVersions', 'LO'],
  '0018,1030': ['ProtocolName', 'LO'],
  '0018,1040': ['ContrastBolusRoute', 'CS'],
  '0018,1041': ['ContrastBolusVolume', 'DS'],
  '0018,1042': ['ContrastBolusStartTime', 'TM'],
  '0018,1043': ['ContrastBolusStopTime', 'TM'],
  '0018,1044': ['ContrastBolusTotalDose', 'DS'],
  '0018,1045': ['SyringeCounts', 'IS'],
  '0018,1046': ['ContrastFlowRate', 'DS'],
  '0018,1047': ['ContrastFlowDuration', 'DS'],
  '0018,1048': ['ContrastBolusIngredient', 'CS'],
  '0018,1049': ['ContrastBolusIngredientConcentration', 'DS'],
  '0018,1050': ['SpatialResolution', 'DS'],
  '0018,1051': ['TriggerTime', 'IS'],
  '0018,1052': ['TriggerSourceOrType', 'CS'],
  '0018,1053': ['RRIntervalTime', 'IS'],
  '0018,1054': ['CardiacNumberOfImages', 'IS'],
  '0018,1055': ['TriggerWindow', 'IS'],
  '0018,1056': ['ReconstructionDiameter', 'DS'],
  '0018,1057': ['DistanceSourceToDetector', 'DS'],
  '0018,1058': ['DistanceSourceToPatient', 'DS'],
  '0018,1059': ['EstimatedRadiographicMagnificationFactor', 'DS'],
  '0018,1060': ['GantryDetectorTilt', 'DS'],
  '0018,1061': ['GantryAngle', 'DS'],
  '0018,1062': ['FieldOfViewShape', 'CS'],
  '0018,1063': ['FieldOfViewDimensions', 'IS'],
  '0018,1064': ['ExposureTime', 'IS'],
  '0018,1065': ['XRayTubeCurrent', 'IS'],
  '0018,1066': ['Exposure', 'IS'],
  '0018,1072': ['FocalSpot', 'DS'],
  '0018,1074': ['DateOfLastCalibration', 'DA'],
  '0018,1075': ['TimeOfLastCalibration', 'TM'],
  '0018,1088': ['RescaleIntercept', 'DS'],
  '0018,1089': ['RescaleSlope', 'DS'],
  '0018,1090': ['RescaleType', 'LO'],
  '0018,1094': ['WindowCenter', 'DS'],
  '0018,1095': ['WindowWidth', 'DS'],
  '0018,1100': ['ReconstructionFieldOfView', 'DS'],
  '0018,1110': ['SecondaryCaptureDeviceID', 'LO'],
  '0018,1111': ['SecondaryCaptureDeviceManufacturer', 'LO'],
  '0018,1114': ['SecondaryCaptureDeviceManufacturersModelName', 'LO'],
  '0018,1115': ['SecondaryCaptureDeviceSoftwareVersions', 'LO'],
  '0018,1120': ['HardcopyCreationDeviceID', 'LO'],
  '0018,1121': ['HardcopyCreationDeviceManufacturer', 'LO'],
  '0018,1124': ['HardcopyCreationDeviceManufacturersModelName', 'LO'],
  '0018,1125': ['HardcopyCreationDeviceSoftwareVersions', 'LO'],
  '0018,1130': ['Laterality', 'CS'],
  '0018,1131': ['ImageLaterality', 'CS'],
  '0018,1133': ['VolumetricProperties', 'CS'],
  '0018,1134': ['VolumeBasedCalculationTechnique', 'CS'],
  '0018,1135': ['RespiratoryMotionCompensationTechnique', 'CS'],
  '0018,1136': ['RespiratorySignalSource', 'CS'],
  '0018,1137': ['IrradiationEventUID', 'UI'],
  '0018,1140': ['AcquisitionDuration', 'IS'],
  '0018,1200': ['DateOfSecondaryCapture', 'DA'],
  '0018,1201': ['TimeOfSecondaryCapture', 'TM'],
  '0018,1210': ['DigitalImageFinalFile', 'LO'],
  '0018,1211': ['BurnedInAnnotation', 'CS'],
  '0018,1212': ['RecognizableVisualFeatures', 'CS'],
  '0018,1213': ['VisualPDFReference', 'ST'],
  '0020,000D': ['StudyInstanceUID', 'UI'],
  '0020,000E': ['SeriesInstanceUID', 'UI'],
  '0020,0010': ['StudyID', 'SH'],
  '0020,0011': ['SeriesNumber', 'IS'],
  '0020,0012': ['AcquisitionNumber', 'IS'],
  '0020,0013': ['InstanceNumber', 'IS'],
  '0020,0014': ['IsotopeNumber', 'IS'],
  '0020,0015': ['PhaseNumber', 'IS'],
  '0020,0020': ['PatientOrientation', 'CS'],
  '0020,0030': ['ImagePositionPatient', 'DS'],
  '0020,0032': ['ImagePositionPatient', 'DS'],
  '0020,0035': ['ImageOrientationPatient', 'DS'],
  '0020,0037': ['ImageOrientationPatient', 'DS'],
  '0020,0052': ['FrameOfReferenceUID', 'UI'],
  '0020,0053': ['TemporalPositionIdentifier', 'IS'],
  '0020,0100': ['TemporalResolution', 'DS'],
  '0020,0105': ['NumberOfTemporalPositions', 'IS'],
  '0020,0110': ['TemporalResolution', 'DS'],
  '0020,1000': ['SeriesInStudy', 'IS'],
  '0020,1001': ['AcquisitionsInSeries', 'IS'],
  '0020,1002': ['ImagesInAcquisition', 'IS'],
  '0020,1003': ['ImagesInSeries', 'IS'],
  '0020,1004': ['AcquisitionsInStudy', 'IS'],
  '0020,1010': ['NumberOfStudyRelatedSeries', 'IS'],
  '0020,1011': ['NumberOfStudyRelatedInstances', 'IS'],
  '0020,1012': ['NumberOfSeriesRelatedInstances', 'IS'],
  '0020,1040': ['PositionReferenceIndicator', 'LO'],
  '0020,1041': ['SliceLocation', 'DS'],
  '0020,1070': ['OtherStudyNumbers', 'IS'],
  // Image Pixel (0028)
  '0028,0002': ['SamplesPerPixel', 'US'],
  '0028,0004': ['PhotometricInterpretation', 'CS'],
  '0028,0006': ['PlanarConfiguration', 'US'],
  '0028,0008': ['NumberOfFrames', 'IS'],
  '0028,0010': ['Rows', 'US'],
  '0028,0011': ['Columns', 'US'],
  '0028,0012': ['Planes', 'US'],
  '0028,0014': ['UltrasoundColorDataPresent', 'US'],
  '0028,0030': ['PixelSpacing', 'DS'],
  '0028,0031': ['ZoomFactor', 'DS'],
  '0028,0034': ['PixelAspectRatio', 'IS'],
  '0028,0100': ['BitsAllocated', 'US'],
  '0028,0101': ['BitsStored', 'US'],
  '0028,0102': ['HighBit', 'US'],
  '0028,0103': ['PixelRepresentation', 'US'],
  '0028,0106': ['SmallestImagePixelValue', 'US'],
  '0028,0107': ['LargestImagePixelValue', 'US'],
  '0028,0108': ['SmallestPixelValueInSeries', 'US'],
  '0028,0109': ['LargestPixelValueInSeries', 'US'],
  '0028,0110': ['SmallestImagePixelValue', 'SS'],
  '0028,0111': ['LargestImagePixelValue', 'SS'],
  '0028,0112': ['SmallestPixelValueInSeries', 'SS'],
  '0028,0113': ['LargestPixelValueInSeries', 'SS'],
  '0028,0120': ['PixelPaddingValue', 'US'],
  '0028,0121': ['PixelPaddingRangeLimit', 'US'],
  '0028,0190': ['PixelPaddingValue', 'SS'],
  '0028,0191': ['PixelPaddingRangeLimit', 'SS'],
  '0028,0200': ['ImagePlanePixelSpacing', 'DS'],
  '0028,0202': ['FocalPlanePixelSpacing', 'DS'],
  '0028,0203': ['ZPositionOfImagePlane', 'DS'],
  '0028,0204': ['ZPositionOfFocalPlane', 'DS'],
  '0028,0300': ['GridSpacing', 'DS'],
  '0028,0301': ['GridType', 'CS'],
  '0028,0302': ['GridThickness', 'DS'],
  '0028,0303': ['GridAspectRatio', 'IS'],
  '0028,0304': ['GridPeriod', 'DS'],
  '0028,0400': ['DataRepresentation', 'CS'],
  '0028,0402': ['PixelDataProviderURL', 'UR'],
  '0028,0500': ['PlexogramResolution', 'DS'],
  '0028,0501': ['PlexogramGeometry', 'CS'],
  '0028,0600': ['VerifyingObserverSequence', 'SQ'],
  '0028,0602': ['CurveLabel', 'SH'],
  '0028,0604': ['PixelIntensityRelationship', 'CS'],
  '0028,0606': ['PixelIntensityRelationshipSign', 'SS'],
  '0028,0608': ['WindowCenter', 'DS'],
  '0028,0610': ['WindowWidth', 'DS'],
  '0028,0612': ['RescaleIntercept', 'DS'],
  '0028,0614': ['RescaleSlope', 'DS'],
  '0028,0616': ['RescaleType', 'LO'],
  '0028,0618': ['WindowCenterWidthExplanation', 'LO'],
  '0028,0620': ['VOILUTSequence', 'SQ'],
  '0028,0630': ['VOILUTFunction', 'CS'],
  '0028,0700': ['ICCProfile', 'OB'],
  '0028,0701': ['ColorSpace', 'CS'],
  '0028,0800': ['BitsGrouped', 'US'],
  '0028,0900': ['ICCProfile', 'OB'],
  '0028,0901': ['ColorSpace', 'CS'],
  '0028,0902': ['TokenIdentifier', 'US'],
  '0028,0903': ['TokenCreator', 'LO'],
  '0028,1100': ['ReconcileKey', 'US'],
  '0028,1101': ['ReconcileKey', 'US'],
  '0028,1102': ['ReconcileKey', 'US'],
  '0028,1200': ['PixelDataProviderURL', 'UR'],
  // Study (0032) / Visit (0038)
  '0032,000A': ['StudyStatusID', 'IS'],
  '0032,000C': ['StudyPriorityID', 'IS'],
  '0032,0012': ['StudyIDIssuer', 'LO'],
  '0032,0032': ['StudyVerifiedDate', 'DA'],
  '0032,0033': ['StudyVerifiedTime', 'TM'],
  '0032,0034': ['StudyReadDate', 'DA'],
  '0032,0035': ['StudyReadTime', 'TM'],
  '0032,1000': ['ScheduledStudyStartDate', 'DA'],
  '0032,1001': ['ScheduledStudyStartTime', 'TM'],
  '0032,1010': ['ScheduledStudyStopDate', 'DA'],
  '0032,1011': ['ScheduledStudyStopTime', 'TM'],
  '0032,1020': ['ScheduledProcedureStepStartDate', 'DA'],
  '0032,1021': ['ScheduledProcedureStepStartTime', 'TM'],
  '0032,1030': ['ScheduledProcedureStepEndDate', 'DA'],
  '0032,1031': ['ScheduledProcedureStepEndTime', 'TM'],
  '0032,1040': ['ScheduledProcedureStepStatus', 'CS'],
  '0032,1041': ['ScheduledProcedureStepPriority', 'CS'],
  '0032,1050': ['ScheduledProcedureStepLocation', 'SH'],
  '0032,1060': ['ScheduledProcedureStepID', 'SH'],
  '0032,1070': ['RequestedProcedureID', 'SH'],
  '0038,0004': ['ReferencedPatientAliasSequence', 'SQ'],
  '0038,0008': ['VisitIndicator', 'CS'],
  '0038,0010': ['AdmissionID', 'LO'],
  '0038,0011': ['IssuerOfAdmissionID', 'LO'],
  '0038,0014': ['AdmittingDate', 'DA'],
  '0038,0015': ['AdmittingTime', 'TM'],
  '0038,0016': ['DischargeDate', 'DA'],
  '0038,0017': ['DischargeTime', 'TM'],
  '0038,001A': ['DischargeDiagnosisDescription', 'LO'],
  '0038,0020': ['DischargeDiagnosisCodeSequence', 'SQ'],
  '0038,0030': ['SpecialNeeds', 'LO'],
  '0038,0040': ['ServiceEpisodeID', 'LO'],
  '0038,0041': ['IssuerOfServiceEpisodeID', 'LO'],
  '0038,0050': ['PatientState', 'LO'],
  '0038,0060': ['PatientClinicalTrialParticipationSequence', 'SQ'],
  '0038,0100': ['PertinentDocumentsSequence', 'SQ'],
  '0038,0200': ['PatientBirthName', 'PN'],
  '0038,0300': ['PatientReligiousPreference', 'LO'],
  '0038,0400': ['PatientInsurancePlanCodeSequence', 'SQ'],
  '0038,0500': ['PatientMotherBirthName', 'PN'],
  // Requested/Performed Procedure (0040)
  '0040,0001': ['ScheduledStationAETitle', 'AE'],
  '0040,0002': ['ScheduledProcedureStepStartDate', 'DA'],
  '0040,0003': ['ScheduledProcedureStepStartTime', 'TM'],
  '0040,0004': ['ScheduledProcedureStepEndDate', 'DA'],
  '0040,0005': ['ScheduledProcedureStepEndTime', 'TM'],
  '0040,0006': ['ScheduledPerformingPhysicianName', 'PN'],
  '0040,0007': ['ScheduledProcedureStepDescription', 'LO'],
  '0040,0008': ['ScheduledProtocolCodeSequence', 'SQ'],
  '0040,0009': ['ScheduledProcedureStepID', 'SH'],
  '0040,0010': ['ScheduledStationName', 'SH'],
  '0040,0011': ['ScheduledProcedureStepLocation', 'SH'],
  '0040,0020': ['ScheduledProcedureStepStatus', 'CS'],
  '0040,0241': ['PerformedStationAETitle', 'AE'],
  '0040,0242': ['PerformedProcedureStepStartDate', 'DA'],
  '0040,0243': ['PerformedProcedureStepStartTime', 'TM'],
  '0040,0244': ['PerformedProcedureStepEndDate', 'DA'],
  '0040,0245': ['PerformedProcedureStepEndTime', 'TM'],
  '0040,0250': ['PerformedProcedureStepStatus', 'CS'],
  '0040,0251': ['PerformedProcedureStepID', 'SH'],
  '0040,0252': ['PerformedProcedureStepDescription', 'LO'],
  '0040,0253': ['PerformedProcedureTypeDescription', 'LO'],
  '0040,0254': ['PerformedProtocolCodeSequence', 'SQ'],
  '0040,0255': ['PerformedProcedureStepDiscontinuationReasonCodeSequence', 'SQ'],
  '0040,0260': ['PerformedProcedureStepInCharge', 'PN'],
  '0040,0270': ['BillingSuppliesAndDevicesSequence', 'SQ'],
  '0040,0271': ['BillingItemSequence', 'SQ'],
  '0040,0280': ['CommentsOnPerformedProcedureStep', 'ST'],
  '0040,0300': ['ScheduledStepAttributesSequence', 'SQ'],
  '0040,0310': ['RequestedProcedureCodeSequence', 'SQ'],
  '0040,0311': ['ReasonForRequestedProcedureCodeSequence', 'SQ'],
  '0040,0312': ['RequestedProcedurePriority', 'CS'],
  '0040,0313': ['PatientTransportArrangements', 'LO'],
  '0040,0314': ['RequestedProcedureLocation', 'LO'],
  '0040,0315': ['PlacerOrderNumberProcedure', 'SH'],
  '0040,0316': ['FillerOrderNumberProcedure', 'SH'],
  '0040,0317': ['RequestedProcedureComment', 'LO'],
  '0040,0318': ['ReasonForRequestedProcedure', 'LO'],
  '0040,0319': ['RequestedProcedureID', 'SH'],
  '0040,0320': ['OrderPlacerIdentifierSequence', 'SQ'],
  '0040,0321': ['OrderFillerIdentifierSequence', 'SQ'],
  '0040,0330': ['RequestedProcedureSequence', 'SQ'],
  '0040,0340': ['PerformedProcedureSequence', 'SQ'],
  '0040,0400': ['CommentsOnScheduledProcedureStep', 'ST'],
  '0040,0500': ['ScheduledSpecimenSequence', 'SQ'],
  '0040,0510': ['SpecimenAccessionNumber', 'LO'],
  '0040,0520': ['AcquisitionContextSequence', 'SQ'],
  '0040,0550': ['SpecimenSequence', 'SQ'],
  '0040,0560': ['SlideIdentifier', 'LO'],
  '0040,0600': ['SpecimenDescriptionSequence', 'SQ'],
  '0040,0710': ['SpecimenTypeCodeSequence', 'SQ'],
  '0040,0720': ['SpecimenShortDescription', 'LO'],
  '0040,0730': ['SpecimenDetailedDescription', 'ST'],
  '0040,1001': ['RequestedProcedureID', 'SH'],
  '0040,1002': ['ReasonForRequestedProcedure', 'LO'],
  '0040,1003': ['RequestedProcedurePriority', 'CS'],
  '0040,1004': ['PatientTransportArrangements', 'LO'],
  '0040,1005': ['RequestedProcedureLocation', 'LO'],
  '0040,1006': ['PlacerOrderNumberProcedure', 'SH'],
  '0040,1007': ['FillerOrderNumberProcedure', 'SH'],
  '0040,1008': ['RequestedProcedureComment', 'LO'],
  '0040,1009': ['RequestedProcedureCodeSequence', 'SQ'],
  '0040,1010': ['ReasonForRequestedProcedureCodeSequence', 'SQ'],
  '0040,1011': ['ConfidentialityCode', 'CS'],
  '0040,1012': ['SpecialNeeds', 'LO'],
  '0040,1013': ['RequestedProcedureDescription', 'LO'],
  '0040,1014': ['RequestedProcedureComments', 'LT'],
  '0040,1101': ['PersonName', 'PN'],
  '0040,1102': ['PersonTelephoneNumbers', 'LO'],
  '0040,1103': ['PersonAddress', 'LO'],
  '0040,1104': ['PersonTelecomInformation', 'LO'],
  '0040,2001': ['OrderPlacerIdentifierSequence', 'SQ'],
  '0040,2002': ['OrderFillerIdentifierSequence', 'SQ'],
  '0040,2003': ['LocalNamespaceEntityID', 'UI'],
  '0040,2004': ['UniversalEntityID', 'UI'],
  '0040,2005': ['UniversalEntityIDType', 'CS'],
  '0040,2006': ['OrderPlacerIdentifierSequence', 'SQ'],
  '0040,2007': ['OrderFillerIdentifierSequence', 'SQ'],
  '0040,2008': ['OrderCallbackPhoneNumber', 'SH'],
  '0040,2009': ['OrderCallbackTelecomInformation', 'LO'],
  '0040,2010': ['OrderStatus', 'CS'],
  '0040,2011': ['OrderStatusDate', 'DA'],
  '0040,2012': ['OrderStatusTime', 'TM'],
  '0040,2013': ['OrderEnteredDate', 'DA'],
  '0040,2014': ['OrderEnteredTime', 'TM'],
  '0040,2015': ['OrderEnteredBy', 'PN'],
  '0040,2016': ['OrderEnteredForWhom', 'PN'],
  '0040,2017': ['OrderEntererLocation', 'SH'],
  '0040,2018': ['OrderEnteredForWhom', 'PN'],
  '0040,2019': ['OrderCallbackPhoneNumber', 'SH'],
  '0040,2020': ['OrderCallbackTelecomInformation', 'LO'],
  '0040,2400': ['RequestedProcedureComments', 'LT'],
  '0042,0010': ['DocumentTitle', 'ST'],
  '0042,0011': ['EncryptedAttributesSequence', 'SQ'],
  '0042,0012': ['ScheduledProcedureStepSequence', 'SQ'],
  '0042,0013': ['PerformedProcedureStepSequence', 'SQ'],
  '0042,0014': ['ScheduledProcedureStepID', 'SH'],
  '0042,0015': ['ScheduledProcedureStepDescription', 'LO'],
  '0042,0016': ['ScheduledProcedureStepStartDate', 'DA'],
  '0042,0017': ['ScheduledProcedureStepStartTime', 'TM'],
  '0042,0018': ['ScheduledProcedureStepLocation', 'SH'],
  '0042,0019': ['ScheduledProcedureStepStatus', 'CS'],
  '0042,0020': ['PerformedProcedureStepID', 'SH'],
  '0042,0021': ['PerformedProcedureStepDescription', 'LO'],
  '0042,0022': ['PerformedProcedureStepStartDate', 'DA'],
  '0042,0023': ['PerformedProcedureStepStartTime', 'TM'],
  '0042,0024': ['PerformedProcedureStepStatus', 'CS'],
  '0042,0025': ['PerformedProcedureStepEndDate', 'DA'],
  '0042,0026': ['PerformedProcedureStepEndTime', 'TM'],
  '0042,0027': ['PerformedProcedureStepInCharge', 'PN'],
  '0042,0028': ['CommentsOnPerformedProcedureStep', 'ST'],
  '0042,0029': ['PerformedProcedureStepDiscontinuationReasonCodeSequence', 'SQ'],
  '0042,0030': ['RequestedProcedureID', 'SH'],
  '0042,0031': ['RequestedProcedureDescription', 'LO'],
  '0042,0032': ['RequestedProcedureCodeSequence', 'SQ'],
  '0042,0033': ['ReasonForRequestedProcedureCodeSequence', 'SQ'],
  '0042,0034': ['RequestedProcedurePriority', 'CS'],
  '0042,0035': ['PatientTransportArrangements', 'LO'],
  '0042,0036': ['RequestedProcedureLocation', 'LO'],
  '0042,0037': ['PlacerOrderNumberProcedure', 'SH'],
  '0042,0038': ['FillerOrderNumberProcedure', 'SH'],
  '0042,0039': ['RequestedProcedureComment', 'LO'],
  '0042,0040': ['ConfidentialityCode', 'CS'],
  '0042,0041': ['SpecialNeeds', 'LO'],
  '0042,0042': ['RequestedProcedureComments', 'LT'],
  '0042,0043': ['OrderPlacerIdentifierSequence', 'SQ'],
  '0042,0044': ['OrderFillerIdentifierSequence', 'SQ'],
  '0042,0045': ['LocalNamespaceEntityID', 'UI'],
  '0042,0046': ['UniversalEntityID', 'UI'],
  '0042,0047': ['UniversalEntityIDType', 'CS'],
  '0042,0048': ['OrderCallbackPhoneNumber', 'SH'],
  '0042,0049': ['OrderCallbackTelecomInformation', 'LO'],
  '0042,0050': ['OrderStatus', 'CS'],
  '0042,0051': ['OrderStatusDate', 'DA'],
  '0042,0052': ['OrderStatusTime', 'TM'],
  '0042,0053': ['OrderEnteredDate', 'DA'],
  '0042,0054': ['OrderEnteredTime', 'TM'],
  '0042,0055': ['OrderEnteredBy', 'PN'],
  '0042,0056': ['OrderEnteredForWhom', 'PN'],
  '0042,0057': ['OrderEntererLocation', 'SH'],
  '0042,0058': ['OrderEnteredForWhom', 'PN'],
  '0042,0059': ['OrderCallbackPhoneNumber', 'SH'],
  '0042,0060': ['OrderCallbackTelecomInformation', 'LO'],
  '0043,0001': ['VariablePixelData', 'OB'],
  '0043,0002': ['VariableNextDataGroup', 'UL'],
  '0043,0003': ['VariablePixelData', 'OW'],
  '0043,0004': ['VariableNextDataGroup', 'UL'],
  '0043,0005': ['VariablePixelData', 'OB'],
  '0043,0006': ['VariableNextDataGroup', 'UL'],
  '0043,0007': ['VariablePixelData', 'OW'],
  '0043,0008': ['VariableNextDataGroup', 'UL'],
  '0043,0009': ['VariablePixelData', 'OB'],
  '0043,0010': ['VariableNextDataGroup', 'UL'],
  '0043,0011': ['VariablePixelData', 'OW'],
  '0043,0012': ['VariableNextDataGroup', 'UL'],
  '0043,0013': ['VariablePixelData', 'OB'],
  '0043,0014': ['VariableNextDataGroup', 'UL'],
  '0043,0015': ['VariablePixelData', 'OW'],
  '0043,0016': ['VariableNextDataGroup', 'UL'],
  '0043,0017': ['VariablePixelData', 'OB'],
  '0043,0018': ['VariableNextDataGroup', 'UL'],
  '0043,0019': ['VariablePixelData', 'OW'],
  '0043,0020': ['VariableNextDataGroup', 'UL'],
  '0043,0021': ['VariablePixelData', 'OB'],
  '0043,0022': ['VariableNextDataGroup', 'UL'],
  '0043,0023': ['VariablePixelData', 'OW'],
  '0043,0024': ['VariableNextDataGroup', 'UL'],
  '0043,0025': ['VariablePixelData', 'OB'],
  '0043,0026': ['VariableNextDataGroup', 'UL'],
  '0043,0027': ['VariablePixelData', 'OW'],
  '0043,0028': ['VariableNextDataGroup', 'UL'],
  '0043,0029': ['VariablePixelData', 'OB'],
  '0043,0030': ['VariableNextDataGroup', 'UL'],
  '0043,0031': ['VariablePixelData', 'OW'],
  '0043,0032': ['VariableNextDataGroup', 'UL'],
  '0043,0033': ['VariablePixelData', 'OB'],
  '0043,0034': ['VariableNextDataGroup', 'UL'],
  '0043,0035': ['VariablePixelData', 'OW'],
  '0043,0036': ['VariableNextDataGroup', 'UL'],
  '0043,0037': ['VariablePixelData', 'OB'],
  '0043,0038': ['VariableNextDataGroup', 'UL'],
  '0043,0039': ['VariablePixelData', 'OW'],
  '0043,0040': ['VariableNextDataGroup', 'UL'],
  '0043,0041': ['VariablePixelData', 'OB'],
  '0043,0042': ['VariableNextDataGroup', 'UL'],
  '0043,0043': ['VariablePixelData', 'OW'],
  '0043,0044': ['VariableNextDataGroup', 'UL'],
  '0043,0045': ['VariablePixelData', 'OB'],
  '0043,0046': ['VariableNextDataGroup', 'UL'],
  '0043,0047': ['VariablePixelData', 'OW'],
  '0043,0048': ['VariableNextDataGroup', 'UL'],
  '0043,0049': ['VariablePixelData', 'OB'],
  '0043,0050': ['VariableNextDataGroup', 'UL'],
  '0043,0051': ['VariablePixelData', 'OW'],
  '0043,0052': ['VariableNextDataGroup', 'UL'],
  '0043,0053': ['VariablePixelData', 'OB'],
  '0043,0054': ['VariableNextDataGroup', 'UL'],
  '0043,0055': ['VariablePixelData', 'OW'],
  '0043,0056': ['VariableNextDataGroup', 'UL'],
  '0043,0057': ['VariablePixelData', 'OB'],
  '0043,0058': ['VariableNextDataGroup', 'UL'],
  '0043,0059': ['VariablePixelData', 'OW'],
  '0043,0060': ['VariableNextDataGroup', 'UL'],
  '0043,0061': ['VariablePixelData', 'OB'],
  '0043,0062': ['VariableNextDataGroup', 'UL'],
  '0043,0063': ['VariablePixelData', 'OW'],
  '0043,0064': ['VariableNextDataGroup', 'UL'],
  '0043,0065': ['VariablePixelData', 'OB'],
  '0043,0066': ['VariableNextDataGroup', 'UL'],
  '0043,0067': ['VariablePixelData', 'OW'],
  '0043,0068': ['VariableNextDataGroup', 'UL'],
  '0043,0069': ['VariablePixelData', 'OB'],
  '0043,0070': ['VariableNextDataGroup', 'UL'],
  '0043,0071': ['VariablePixelData', 'OW'],
  '0043,0072': ['VariableNextDataGroup', 'UL'],
  '0043,0073': ['VariablePixelData', 'OB'],
  '0043,0074': ['VariableNextDataGroup', 'UL'],
  '0043,0075': ['VariablePixelData', 'OW'],
  '0043,0076': ['VariableNextDataGroup', 'UL'],
  '0043,0077': ['VariablePixelData', 'OB'],
  '0043,0078': ['VariableNextDataGroup', 'UL'],
  '0043,0079': ['VariablePixelData', 'OW'],
  '0043,0080': ['VariableNextDataGroup', 'UL'],
  '0043,0081': ['VariablePixelData', 'OB'],
  '0043,0082': ['VariableNextDataGroup', 'UL'],
  '0043,0083': ['VariablePixelData', 'OW'],
  '0043,0084': ['VariableNextDataGroup', 'UL'],
  '0043,0085': ['VariablePixelData', 'OB'],
  '0043,0086': ['VariableNextDataGroup', 'UL'],
  '0043,0087': ['VariablePixelData', 'OW'],
  '0043,0088': ['VariableNextDataGroup', 'UL'],
  '0043,0089': ['VariablePixelData', 'OB'],
  '0043,0090': ['VariableNextDataGroup', 'UL'],
  '0043,0091': ['VariablePixelData', 'OW'],
  '0043,0092': ['VariableNextDataGroup', 'UL'],
  '0043,0093': ['VariablePixelData', 'OB'],
  '0043,0094': ['VariableNextDataGroup', 'UL'],
  '0043,0095': ['VariablePixelData', 'OW'],
  '0043,0096': ['VariableNextDataGroup', 'UL'],
  '0043,0097': ['VariablePixelData', 'OB'],
  '0043,0098': ['VariableNextDataGroup', 'UL'],
  '0043,0099': ['VariablePixelData', 'OW'],
  '0043,0100': ['VariableNextDataGroup', 'UL'],
  '0043,0101': ['VariablePixelData', 'OB'],
  '0043,0102': ['VariableNextDataGroup', 'UL'],
  '0043,0103': ['VariablePixelData', 'OW'],
  '0043,0104': ['VariableNextDataGroup', 'UL'],
  '0043,0105': ['VariablePixelData', 'OB'],
  '0043,0106': ['VariableNextDataGroup', 'UL'],
  '0043,0107': ['VariablePixelData', 'OW'],
  '0043,0108': ['VariableNextDataGroup', 'UL'],
  '0043,0109': ['VariablePixelData', 'OB'],
  '0043,0110': ['VariableNextDataGroup', 'UL'],
  '0043,0111': ['VariablePixelData', 'OW'],
  '0043,0112': ['VariableNextDataGroup', 'UL'],
  '0043,0113': ['VariablePixelData', 'OB'],
  '0043,0114': ['VariableNextDataGroup', 'UL'],
  '0043,0115': ['VariablePixelData', 'OW'],
  '0043,0116': ['VariableNextDataGroup', 'UL'],
  '0043,0117': ['VariablePixelData', 'OB'],
  '0043,0118': ['VariableNextDataGroup', 'UL'],
  '0043,0119': ['VariablePixelData', 'OW'],
  '0043,0120': ['VariableNextDataGroup', 'UL'],
  '0043,0121': ['VariablePixelData', 'OB'],
  '0043,0122': ['VariableNextDataGroup', 'UL'],
  '0043,0123': ['VariablePixelData', 'OW'],
  '0043,0124': ['VariableNextDataGroup', 'UL'],
  '0043,0125': ['VariablePixelData', 'OB'],
  '0043,0126': ['VariableNextDataGroup', 'UL'],
  '0043,0127': ['VariablePixelData', 'OW'],
  '0043,0128': ['VariableNextDataGroup', 'UL'],
  '0043,0129': ['VariablePixelData', 'OB'],
  '0043,0130': ['VariableNextDataGroup', 'UL'],
  '0043,0131': ['VariablePixelData', 'OW'],
  '0043,0132': ['VariableNextDataGroup', 'UL'],
  '0043,0133': ['VariablePixelData', 'OB'],
  '0043,0134': ['VariableNextDataGroup', 'UL'],
  '0043,0135': ['VariablePixelData', 'OW'],
  '0043,0136': ['VariableNextDataGroup', 'UL'],
  '0043,0137': ['VariablePixelData', 'OB'],
  '0043,0138': ['VariableNextDataGroup', 'UL'],
  '0043,0139': ['VariablePixelData', 'OW'],
  '0043,0140': ['VariableNextDataGroup', 'UL'],
  '0043,0141': ['VariablePixelData', 'OB'],
  '0043,0142': ['VariableNextDataGroup', 'UL'],
  '0043,0143': ['VariablePixelData', 'OW'],
  '0043,0144': ['VariableNextDataGroup', 'UL'],
  '0043,0145': ['VariablePixelData', 'OB'],
  '0043,0146': ['VariableNextDataGroup', 'UL'],
  '0043,0147': ['VariablePixelData', 'OW'],
  '0043,0148': ['VariableNextDataGroup', 'UL'],
  '0043,0149': ['VariablePixelData', 'OB'],
  '0043,0150': ['VariableNextDataGroup', 'UL'],
  '0043,0151': ['VariablePixelData', 'OW'],
  '0043,0152': ['VariableNextDataGroup', 'UL'],
  '0043,0153': ['VariablePixelData', 'OB'],
  '0043,0154': ['VariableNextDataGroup', 'UL'],
  '0043,0155': ['VariablePixelData', 'OW'],
  '0043,0156': ['VariableNextDataGroup', 'UL'],
  '0043,0157': ['VariablePixelData', 'OB'],
  '0043,0158': ['VariableNextDataGroup', 'UL'],
  '0043,0159': ['VariablePixelData', 'OW'],
  '0043,0160': ['VariableNextDataGroup', 'UL'],
  '0043,0161': ['VariablePixelData', 'OB'],
  '0043,0162': ['VariableNextDataGroup', 'UL'],
  '0043,0163': ['VariablePixelData', 'OW'],
  '0043,0164': ['VariableNextDataGroup', 'UL'],
  '0043,0165': ['VariablePixelData', 'OB'],
  '0043,0166': ['VariableNextDataGroup', 'UL'],
  '0043,0167': ['VariablePixelData', 'OW'],
  '0043,0168': ['VariableNextDataGroup', 'UL'],
  '0043,0169': ['VariablePixelData', 'OB'],
  '0043,0170': ['VariableNextDataGroup', 'UL'],
  '0043,0171': ['VariablePixelData', 'OW'],
  '0043,0172': ['VariableNextDataGroup', 'UL'],
  '0043,0173': ['VariablePixelData', 'OB'],
  '0043,0174': ['VariableNextDataGroup', 'UL'],
  '0043,0175': ['VariablePixelData', 'OW'],
  '0043,0176': ['VariableNextDataGroup', 'UL'],
  '0043,0177': ['VariablePixelData', 'OB'],
  '0043,0178': ['VariableNextDataGroup', 'UL'],
  '0043,0179': ['VariablePixelData', 'OW'],
  '0043,0180': ['VariableNextDataGroup', 'UL'],
  '0043,0181': ['VariablePixelData', 'OB'],
  '0043,0182': ['VariableNextDataGroup', 'UL'],
  '0043,0183': ['VariablePixelData', 'OW'],
  '0043,0184': ['VariableNextDataGroup', 'UL'],
  '0043,0185': ['VariablePixelData', 'OB'],
  '0043,0186': ['VariableNextDataGroup', 'UL'],
  '0043,0187': ['VariablePixelData', 'OW'],
  '0043,0188': ['VariableNextDataGroup', 'UL'],
  '0043,0189': ['VariablePixelData', 'OB'],
  '0043,0190': ['VariableNextDataGroup', 'UL'],
  '0043,0191': ['VariablePixelData', 'OW'],
  '0043,0192': ['VariableNextDataGroup', 'UL'],
  '0043,0193': ['VariablePixelData', 'OB'],
  '0043,0194': ['VariableNextDataGroup', 'UL'],
  '0043,0195': ['VariablePixelData', 'OW'],
  '0043,0196': ['VariableNextDataGroup', 'UL'],
  '0043,0197': ['VariablePixelData', 'OB'],
  '0043,0198': ['VariableNextDataGroup', 'UL'],
  '0043,0199': ['VariablePixelData', 'OW'],
  '0043,0200': ['VariableNextDataGroup', 'UL'],
  '0048,0001': ['InternalDetectorFrameTime', 'DS'],
  '0048,0002': ['ExposureSyncError', 'DS'],
  '0048,0003': ['ExposureTimeInMicroseconds', 'DS'],
  '0048,0004': ['XRayTubeCurrentInMicroAmperes', 'DS'],
  '0048,0005': ['ExposureInMicroAmpereSeconds', 'DS'],
  '0048,0006': ['RectificationType', 'CS'],
  '0048,0007': ['HighVoltageCalibrationSequence', 'SQ'],
  '0048,0008': ['HighVoltageCalibrationDate', 'DA'],
  '0048,0009': ['HighVoltageCalibrationTime', 'TM'],
  '0048,0010': ['HighVoltageCalibrationData', 'DS'],
  // Pixel Data (7FE0)
  '7FE0,0010': ['PixelData', 'OW'],
  '7FE0,0011': ['FloatPixelData', 'OW'],
  '7FE0,0012': ['DoubleFloatPixelData', 'OW'],
  'FFFC,FFFC': ['DataSetTrailingPadding', 'OB'],
  'FFFE,E000': ['Item', 'NONE'],
  'FFFE,E00D': ['ItemDelimitationItem', 'NONE'],
  'FFFE,E0DD': ['SequenceDelimitationItem', 'NONE'],
};

// 二进制 / 序列 VR（无需展示为文本）
const BINARY_VRS = new Set(['OB', 'OW', 'OD', 'OF', 'OL', 'OV', 'UN', 'UC', 'UR']);
const SEQUENCE_VRS = new Set(['SQ']);

function formatTag(raw: string): string {
  // dicom-parser 的 elements key 形如 "x00200032"；DICOM 标准显示为大写 "0020,0032"，
  // 与 DICT 的键一致（含 hex 字母 a-f 的标签也必须大写，否则关键字字典匹配失败）。
  const hex = raw.startsWith('x') || raw.startsWith('X') ? raw.slice(1) : raw;
  return (hex.slice(0, 4) + ',' + hex.slice(4, 8)).toUpperCase();
}

function isBinary(vr: string): boolean {
  return BINARY_VRS.has(vr);
}

// 用正确的 reader 取值，避免数值型 VR 读出空串。
function readValue(ds: any, rawTag: string, vr: string): string {
  if (SEQUENCE_VRS.has(vr)) return '(序列 Sequence)';
  if (isBinary(vr)) {
    if (rawTag.toLowerCase() === 'x7fe00010') return '(像素数据 PixelData)';
    return '(二进制数据)';
  }
  try {
    switch (vr) {
      case 'US': {
        const a = ds.uint16(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'SS': {
        const a = ds.int16(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'UL': {
        const a = ds.uint32(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'SL': {
        const a = ds.int32(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'FL': {
        const a = ds.float(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'FD': {
        const a = ds.double(rawTag, 0);
        return a === undefined ? '' : String(a);
      }
      case 'AT': {
        const a = ds.uint16(rawTag, 0);
        const b = ds.uint16(rawTag, 1);
        return a === undefined ? '' : `${a}${b !== undefined ? ',' + b : ''}`;
      }
      default: {
        const s = ds.string(rawTag);
        return s === undefined ? '' : s;
      }
    }
  } catch {
    // 某些 VR 用 string 读会抛错，兜底返回空
    return '';
  }
}

export async function readDicomTags(files: File[]): Promise<DicomTagsResult> {
  const instances: DicomInstanceTags[] = [];
  // 汇总：tag -> { tag, vr, keyword, values[], first }
  const summaryMap = new Map<string, { tag: string; vr: string; keyword: string; values: string[]; first: string }>();
  const order: string[] = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const buf = await f.arrayBuffer();
    const ds = dicomParser.parseDicom(new Uint8Array(buf));
    const tagList = Object.keys(ds.elements);
    const rows: DicomTagRow[] = [];
    for (const rawTag of tagList) {
      const el = ds.elements[rawTag];
      const tag = formatTag(rawTag);
      const dictEntry = DICT[tag];
      const vr = el.vr || dictEntry?.[1] || '';
      const keyword = dictEntry?.[0] || '';
      const value = readValue(ds, rawTag, vr);
      rows.push({ tag, vr, keyword, value });

      let entry = summaryMap.get(tag);
      if (!entry) {
        entry = { tag, vr, keyword, values: [], first: value };
        summaryMap.set(tag, entry);
        order.push(tag);
      }
      if (entry.values.length < 64 && !entry.values.includes(value)) {
        entry.values.push(value);
      }
    }
    // 实例标签：优先 InstanceNumber，否则文件名
    let label = f.name;
    try {
      const inst = ds.string('x00200013');
      if (inst) label = inst;
    } catch {
      /* ignore */
    }
    instances.push({ index: i, label: `${i + 1}. ${label}`, rows });
  }

  const summary: DicomSummaryRow[] = order.map((tag) => {
    const e = summaryMap.get(tag)!;
    return {
      tag: e.tag,
      vr: e.vr,
      keyword: e.keyword,
      value: e.first,
      varies: e.values.length > 1,
      distinctCount: e.values.length,
    };
  });

  return { isDicom: true, instanceCount: files.length, summary, instances };
}

// ---- 序列卡片概览：仅解析首张实例的几个关键 tag，避免解析全部实例 ----
export interface DicomSummary {
  seriesDescription?: string; // 0008,103E
  patientName?: string; // 0010,0010（已把 ^ 转成空格）
  studyDate?: string; // 0008,0020 显示用 "YYYY-MM-DD"
  studyTime?: string; // 0008,0030 显示用 "HH:MM"
}

export async function readDicomSummary(files: File[]): Promise<DicomSummary> {
  const out: DicomSummary = {};
  if (!files.length) return out;
  try {
    const buf = await files[0].arrayBuffer();
    const ds = dicomParser.parseDicom(new Uint8Array(buf));
    const get = (raw: string): string | undefined => {
      try {
        const s = ds.string(raw);
        return s && s.length ? s : undefined;
      } catch {
        return undefined;
      }
    };
    const sd = get('x0008103e');
    if (sd) out.seriesDescription = sd;
    const pn = get('x00100010');
    if (pn) {
      const cleaned = pn.replace(/\^/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleaned) out.patientName = cleaned;
    }
    const d = get('x00080020'); // DA: YYYYMMDD
    if (d && /^\d{8}$/.test(d)) {
      out.studyDate = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    }
    const t = get('x00080030'); // TM: HHMMSS.FFFFFF
    if (t && /^\d{4,6}/.test(t)) {
      out.studyTime = `${t.slice(0, 2)}:${t.slice(2, 4)}`;
    }
  } catch {
    // 解析失败不影响主流程，概览字段留空即可
  }
  return out;
}
